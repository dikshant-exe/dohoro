/** MCP, and importing / exporting workflows (both the API and the screen). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = "http://127.0.0.1:3100";
const auth = { "content-type": "application/json", authorization: "Bearer test-token" };
const example = readFileSync("examples/invoice-email.dohoro.json", "utf8");

async function api(path: string, body?: unknown) {
  const res = await fetch(BASE + path, { method: body === undefined ? "GET" : "POST", headers: auth, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as any };
}
let id = 0;
const rpc = async (method: string, params?: unknown) => (await api("/api/mcp", { jsonrpc: "2.0", id: ++id, method, params })).json;
const tool = async (name: string, args: Record<string, unknown> = {}) => (await rpc("tools/call", { name, arguments: args })).result;

describe("MCP and workflow packages", () => {
  let workflowId = "";

  it("imports a package without trusting it", async () => {
    const pkg = JSON.parse(example);
    pkg.workflows[0].provenance.reviewedAt = new Date().toISOString();
    pkg.workflows[0].apiKey = "sk-should-never-be-kept";
    const made = await api("/api/workflows", pkg);
    assert.equal(made.status, 200, JSON.stringify(made.json));
    workflowId = made.json.workflowIds[0];
    const spec = (await api(`/api/workflows/${workflowId}`)).json.spec;
    assert.ok(!spec.provenance.reviewedAt, "must be reviewed again");
    assert.ok(!JSON.stringify(spec).includes("sk-should-never-be-kept"));
    assert.equal((await api("/api/workflows", { workflows: [{ nonsense: true }] })).status, 422);
  });

  it("exports a package that imports again", async () => {
    const out = await api(`/api/workflows/${workflowId}/actions`, { action: "export" });
    assert.equal(out.status, 200, JSON.stringify(out.json));
    assert.deepEqual([out.json.package.includes.credentials, out.json.package.includes.runData], [false, false]);
    assert.equal((await api("/api/workflows", out.json.package)).status, 200);
  });

  it("refuses MCP without the token", async () => {
    const res = await fetch(`${BASE}/api/mcp`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    assert.equal(res.status, 401);
  });

  it("answers every MCP tool, and preparing never starts a run", async () => {
    assert.equal((await rpc("initialize")).result.serverInfo.name, "dohoro");
    assert.equal((await rpc("tools/list")).result.tools.length, 6);
    assert.ok((await tool("list_workflows")).content[0].text.includes(workflowId));
    assert.ok((await tool("describe_workflow", { workflowId })).structuredContent.inputs.length);

    const input = { recipient: "a@example.com", subject: "S", message: "M", attachment: "INV-1041" };
    assert.equal((await tool("prepare_run", { workflowId, inputs: {} })).isError, true);
    const run = (await tool("prepare_run", { workflowId, inputs: input })).structuredContent;
    assert.equal(run.status, "queued", JSON.stringify(run));
    const status = (await tool("get_run_status", { runId: run.runId })).structuredContent;
    assert.equal(status.status, "queued");
    assert.deepEqual((await tool("get_run_outputs", { runId: run.runId })).structuredContent.reviews, []);
    assert.equal((await tool("cancel_run", { runId: run.runId })).structuredContent.status, "cancelled");
    assert.equal((await tool("nope")).isError, true);
    assert.equal((await rpc("nope")).error.code, -32601);
  });

  it("imports and exports from the Workflows screen, and prepares email from the Email screen", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`${BASE}/?key=test-token`);
      const count = async () => (await api("/api/workflows")).json.workflows.length;
      const before = await count();
      await page.goto(`${BASE}/library`);
      await page.locator('input[type="file"]').setInputFiles("examples/invoice-email.dohoro.json");
      await page.getByText("Imported workflow package.").waitFor();
      assert.equal(await count(), before + 1);
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).first().click()]);
      assert.match(download.suggestedFilename(), /\.doneonce\.json$/);
      assert.equal(JSON.parse(readFileSync(await download.path(), "utf8")).packageVersion, 1);

      await page.goto(`${BASE}/email`);
      await page.getByLabel("CSV rows").fill("Name,Email\nAsha,screen@example.com");
      await page.getByLabel("Subject").fill("Hi {Name}");
      await page.getByLabel("Message", { exact: true }).fill("Dear {Name}");
      await page.getByLabel("These people expect to hear from me.").check();
      await page.getByRole("button", { name: "Prepare drafts" }).click();
      const row = page.getByTestId("email-row").filter({ hasText: "screen@example.com" });
      await row.waitFor();
      await page.getByRole("button", { name: "Approve all" }).click();
      await row.getByText("Approved", { exact: true }).waitFor();
    } finally {
      await browser.close();
    }
  });
});

describe("MCP permissions and audit log", () => {
  const scopes = (v: { read: boolean; prepare: boolean; cancel: boolean }) => api("/api/settings", { action: "mcp", mcp: v });
  const all = { read: true, prepare: true, cancel: true };

  it("hides and refuses tools that are turned off, and still lets the others work", async () => {
    try {
      assert.equal((await scopes({ read: true, prepare: false, cancel: false })).status, 200);
      const names = (await rpc("tools/list")).result.tools.map((t: { name: string }) => t.name);
      assert.ok(names.includes("list_workflows"));
      assert.ok(!names.includes("prepare_run") && !names.includes("cancel_run"));
      const denied = await tool("prepare_run", { workflowId: "x" });
      assert.equal(denied.isError, true);
      assert.match(denied.content[0].text, /turned off/);
      assert.equal((await tool("cancel_run", { runId: "x" })).isError, true);
      assert.ok(Array.isArray((await tool("list_workflows")).structuredContent.workflows));
      await scopes({ read: false, prepare: true, cancel: true });
      assert.equal((await tool("list_workflows")).isError, true, "reading can be turned off too");
    } finally {
      await scopes(all);
    }
    assert.equal((await rpc("tools/list")).result.tools.length, 6);
  });

  it("rejects a settings change that is not a yes or no", async () => {
    assert.equal((await api("/api/settings", { action: "mcp", mcp: { read: "yes" } })).status, 400);
  });

  it("records calls without keeping any values", async () => {
    await tool("prepare_run", { workflowId: "nope", csv: "Name,Email\nPRIVATE-PERSON,private@example.com" });
    const log = (await api("/api/mcp")).json.recent as { tool: string; outcome: string; args: string[] }[];
    assert.ok(log.length > 0);
    const last = log.find((e) => e.tool === "prepare_run" && e.outcome === "error")!;
    assert.deepEqual(last.args.sort(), ["csv", "workflowId"]);
    assert.ok(!JSON.stringify(log).includes("PRIVATE-PERSON") && !JSON.stringify(log).includes("private@example.com"));
    assert.ok(log.some((e) => e.outcome === "denied"), "refused calls are recorded");
  });

});

describe("agent keys", () => {
  const asAgent = async (token: string, path: string, body?: unknown) => {
    const res = await fetch(BASE + path, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json().catch(() => ({}))) as any };
  };
  const call = (token: string, name: string, args: Record<string, unknown> = {}) =>
    asAgent(token, "/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  let reader = { id: "", token: "" };
  let preparer = { id: "", token: "" };

  it("creates keys, shows each once, and stores only a fingerprint", async () => {
    const a = await api("/api/settings", { action: "agent-create", name: "Reader bot", scopes: { read: true, prepare: false, cancel: false } });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.match(a.json.token, /^dhk_/);
    reader = { id: a.json.agent.id, token: a.json.token };
    const b = await api("/api/settings", { action: "agent-create", name: "Preparer bot", scopes: { read: true, prepare: true, cancel: false } });
    preparer = { id: b.json.agent.id, token: b.json.token };
    const settings = JSON.stringify((await api("/api/settings")).json);
    assert.ok(!settings.includes(reader.token) && !settings.includes("hash"), "neither the key nor its fingerprint is sent to the screen");
    assert.deepEqual((await api("/api/settings")).json.agents.map((x: any) => x.name).sort(), ["Preparer bot", "Reader bot"]);
    assert.equal((await api("/api/settings", { action: "agent-create", name: "  " })).status, 400);
  });

  it("an agent key works for its tools only, with its own permissions", async () => {
    const list = await asAgent(reader.token, "/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" });
    assert.deepEqual(list.json.result.tools.map((t: any) => t.name).sort(), ["describe_workflow", "get_run_outputs", "get_run_status", "list_workflows"]);
    assert.equal((await call(reader.token, "list_workflows")).json.result.isError, undefined);
    const refused = (await call(reader.token, "prepare_run", { workflowId: "x" })).json.result;
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /turned off for this agent/);
    const prep = (await call(preparer.token, "prepare_run", { workflowId: "nope" })).json.result;
    assert.match(prep.content[0].text, /Workflow not found/, "it is allowed to try, and the real error comes back");
    assert.equal((await call(preparer.token, "cancel_run", { runId: "x" })).json.result.isError, true);
  });

  it("an agent can see only the runs it prepared, never the owner's or another agent's", async () => {
    const wid = (await api("/api/workflows")).json.workflows[0].id as string;
    const input = { recipient: "a@example.com", subject: "S", message: "M", attachment: "INV-1041" };
    const owners = (await tool("prepare_run", { workflowId: wid, inputs: input })).structuredContent.runId as string;
    const mine = (await call(preparer.token, "prepare_run", { workflowId: wid, inputs: input })).json.result.structuredContent?.runId as string;
    assert.ok(mine, "the agent prepared its own run");
    const status = async (token: string, runId: string) => (await call(token, "get_run_status", { runId })).json.result;
    assert.equal((await status(preparer.token, mine)).isError, undefined, "it sees its own run");
    assert.equal((await status(preparer.token, owners)).isError, true, "but not the owner's");
    assert.equal((await status(reader.token, mine)).isError, true, "and another agent cannot see it");
    assert.equal((await tool("get_run_status", { runId: mine })).isError, undefined, "the owner sees every run");
  });

  it("each agent key has its own request budget, so one noisy agent does not block the others", async () => {
    let limited = 0;
    for (let i = 0; i < 130; i++) if ((await asAgent(preparer.token, "/api/mcp", { jsonrpc: "2.0", id: i, method: "tools/list" })).status === 429) limited++;
    assert.ok(limited > 0, "the noisy agent is slowed down");
    assert.equal((await asAgent(reader.token, "/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" })).status, 200, "the other agent is unaffected");
  });

  it("an agent key cannot be used anywhere else in Dohoro", async () => {
    for (const [path, body] of [["/api/workflows", {}], ["/api/settings", { action: "agent-create", name: "x" }], ["/api/backup", {}], ["/api/runs", {}], ["/api/erase", { confirm: "ERASE" }]] as const) {
      const r = await asAgent(reader.token, path, body);
      assert.ok([401, 403].includes(r.status), `${path} answered ${r.status}`);
    }
    assert.equal((await asAgent(reader.token, "/api/mcp")).status, 401, "and it cannot read the activity log");
  });

  it("refuses a made-up key and one that has been removed", async () => {
    assert.equal((await call("dhk_not-a-real-key", "list_workflows")).status, 401);
    assert.equal((await api("/api/settings", { action: "agent-revoke", id: preparer.id })).status, 200);
    assert.equal((await call(preparer.token, "list_workflows")).status, 401);
    assert.equal((await api("/api/settings", { action: "agent-revoke", id: preparer.id })).status, 404);
  });

  it("the activity log names the agent", async () => {
    const log = (await api("/api/mcp")).json.recent as { agent?: string; tool: string; outcome: string }[];
    assert.ok(log.some((e) => e.agent === "Reader bot" && e.tool === "list_workflows" && e.outcome === "ok"));
    assert.ok(log.some((e) => e.agent === "Reader bot" && e.outcome === "denied"));
    assert.ok(log.some((e) => e.agent === "owner"));
    await api("/api/settings", { action: "agent-revoke", id: reader.id });
  });
});

describe("the official MCP SDK client", () => {
  it("connects with an agent key and can use the tools", async () => {
    const made = await api("/api/settings", { action: "agent-create", name: "sdk client", scopes: { read: true, prepare: true, cancel: true } });
    const statuses: string[] = [];
    const errors: string[] = [];
    const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/api/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${made.json.token}` } },
      fetch: async (url, init) => {
        const res = await fetch(url, init);
        statuses.push(`${init?.method ?? "GET"} ${res.status}`);
        return res;
      },
    });
    const client = new Client({ name: "dohoro-test", version: "1" });
    client.onerror = (e) => errors.push(e.message);
    try {
      await client.connect(transport);
      await client.ping();
      assert.equal((await client.listTools()).tools.length, 6);
      const listed = await client.callTool({ name: "list_workflows", arguments: {} });
      assert.ok(!listed.isError);
      assert.ok((listed.structuredContent as { workflows: unknown[] }).workflows.length);
      // The client asks for a server stream after connecting; "not offered" is 405, never "not allowed".
      await new Promise((r) => setTimeout(r, 500));
      assert.ok(statuses.includes("POST 202"), statuses.join());
      assert.ok(statuses.includes("GET 405"), statuses.join());
      assert.deepEqual(errors, []);
    } finally {
      await client.close();
      await api("/api/settings", { action: "agent-revoke", id: made.json.agent.id });
    }
  });

  it("reports a list whose rows are all blocked as blocked, not as queued", async () => {
    const workflow = (await tool("list_workflows")).structuredContent.workflows[0].id;
    const prepared = (await tool("prepare_run", { workflowId: workflow, csv: "client,email\nX,not-an-email\n" })).structuredContent;
    assert.equal(prepared.status, "preflight-blocked", JSON.stringify(prepared));
    assert.equal((await tool("get_run_status", { runId: prepared.runId })).structuredContent.status, "preflight-blocked");
  });

  it("matches CSV columns itself when an agent sends none, and explains a badly shaped mapping", async () => {
    const workflow = (await api("/api/workflows", JSON.parse(example))).json.workflowIds[0];
    const csv = "client_name,contact_email,invoice_number\nAurora Bakery,billing@aurorabakery.example,INV-1041\n";
    const prepared = (await tool("prepare_run", { workflowId: workflow, csv })).structuredContent;
    assert.equal(prepared.eligible, 1, JSON.stringify(prepared));
    const bad = await tool("prepare_run", { workflowId: workflow, csv, mapping: { recipient: "contact_email" } });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /mapping for "recipient" must look like/);
  });
});
