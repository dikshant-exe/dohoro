/** Bad input, failures, deleting, history, and phone-sized screens. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { chromium } from "playwright";

const BASE = "http://127.0.0.1:3100";
const headers = { "content-type": "application/json", authorization: "Bearer test-token" };
const example = readFileSync("examples/invoice-email.dohoro.json", "utf8");

async function send(method: string, path: string, body?: string) {
  const res = await fetch(BASE + path, { method, headers, body });
  const text = await res.text();
  return { status: res.status, text };
}
const json = async (method: string, path: string, body?: unknown) => {
  const r = await send(method, path, body === undefined ? undefined : JSON.stringify(body));
  return { status: r.status, body: JSON.parse(r.text) as any };
};

describe("errors and housekeeping", () => {
  let workflowId = "";

  it("answers bad input with a clear 4xx, never a crash", async () => {
    workflowId = (await json("POST", "/api/workflows", JSON.parse(example))).body.workflowIds[0];
    const routes = ["recordings", "runs", "preflight", "workflows", "email", "ai", "settings", "mcp", "browser", "recordings/x", "inbox/x", "runs/x/control", "runs/x/repair", "runs/x/items/y", `workflows/${workflowId}/actions`];
    const bodies = ["", "null", "[]", "5", "{bad", '{"workflowId":{}}', '{"title":5}', `{"workflowId":"${workflowId}","mode":"batch","csv":5}`, '{"mode":"browser","startUrl":"javascript:alert(1)"}'];
    const crashed: string[] = [];
    for (const route of routes) {
      for (const body of bodies) {
        // These two are valid: an untitled portal recording.
        if (route === "recordings" && ["", "null", "[]", "5", "{bad", '{"workflowId":{}}'].includes(body)) continue;
        const r = await send("POST", `/api/${route}`, body || undefined);
        if (r.status >= 500) crashed.push(`${route} ${body} -> ${r.status}`);
      }
    }
    assert.deepEqual(crashed, []);
    assert.equal((await send("PATCH", `/api/workflows/${workflowId}`, "null")).status, 400);
  });

  it("refuses a file with more rows than the limit, with a plain message", async () => {
    await json("POST", `/api/workflows/${workflowId}/actions`, { action: "confirm-review" });
    await json("POST", "/api/settings", { action: "limits", limits: { emailsPerDay: 100, maxRows: 3 } });
    try {
      const csv = "Name\n" + ["a", "b", "c", "d"].join("\n");
      const r = await json("POST", "/api/runs", { workflowId, mode: "batch", csv, mapping: {} });
      assert.equal(r.status, 422, JSON.stringify(r.body));
      assert.match(r.body.error, /limit is 3/);
    } finally {
      await json("POST", "/api/settings", { action: "limits", limits: { emailsPerDay: 100, maxRows: 500 } });
    }
  });

  it("takes a 5000-row file: every row is stored and listed, and the page still loads", async () => {
    await json("POST", "/api/settings", { action: "limits", limits: { emailsPerDay: 100, maxRows: 5000 } });
    try {
      const rows = Array.from({ length: 5000 }, (_, i) => `person${i}@example.com,Subject ${i},Hello ${i},INV-1041`);
      const csv = ["email,subject,message,attachment", ...rows].join("\n");
      const mapping = {
        recipient: { kind: "column", value: "email" },
        subject: { kind: "column", value: "subject" },
        message: { kind: "column", value: "message" },
        attachment: { kind: "column", value: "attachment" },
      };
      const started = Date.now();
      const r = await json("POST", "/api/runs", { workflowId, mode: "batch", csv, csvName: "big.csv", mapping, start: false });
      assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
      const detail = await json("GET", `/api/runs/${r.body.runId}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.items.length, 5000, "every row has its own item");
      assert.equal(detail.body.items[4999].rowIndex, 4999);
      assert.ok(Date.now() - started < 60_000, "stored and listed within a minute");
      const page = await fetch(`${BASE}/runs/${r.body.runId}`, { headers });
      assert.equal(page.status, 200);
      await json("DELETE", `/api/runs/${r.body.runId}`);
    } finally {
      await json("POST", "/api/settings", { action: "limits", limits: { emailsPerDay: 100, maxRows: 500 } });
    }
  });

  it("answers broken CSV files with a plain 4xx and creates no run", async () => {
    const before = (await json("GET", "/api/runs")).body.runs.length;
    const mapping = { recipient: { kind: "column", value: "email" }, subject: { kind: "fixed", value: "S" }, message: { kind: "fixed", value: "M" }, attachment: { kind: "fixed", value: "INV-1041" } };
    const broken: Record<string, string> = {
      empty: "",
      "only a header": "email,subject",
      "ragged rows": "email,subject\na@example.com\nb@example.com,x,y,z",
      "unclosed quote": 'email,subject\n"a@example.com,x',
      "binary junk": String.fromCharCode(0, 1, 2, 255, 254, 0, 13, 10, 0),
      "one huge field": `email\n${"x".repeat(1_500_000)}`,
    };
    const problems: string[] = [];
    for (const [name, csv] of Object.entries(broken)) {
      const r = await json("POST", "/api/runs", { workflowId, mode: "batch", csv, csvName: "bad.csv", mapping, start: false });
      if (r.status >= 500) problems.push(`${name}: server error ${r.status}`);
      else if (r.status === 200 && ["empty", "only a header", "binary junk"].includes(name)) problems.push(`${name}: was accepted`);
      if (r.status >= 400 && typeof r.body.error !== "string") problems.push(`${name}: no plain message`);
    }
    assert.deepEqual(problems, []);
    const after = (await json("GET", "/api/runs")).body.runs;
    for (const run of after.slice(0, Math.max(0, after.length - before))) await json("DELETE", `/api/runs/${run.id}`);
  });

  it("downloads a backup and refuses a file that is not one", async () => {
    const res = await fetch(`${BASE}/api/backup`, { headers });
    assert.equal(res.status, 200);
    const file = Buffer.from(await res.arrayBuffer());
    assert.equal(file.subarray(0, 5).toString(), "DHBK1");
    assert.ok(!file.includes("app-pass"));
    const bad = await fetch(`${BASE}/api/backup`, { method: "POST", headers: { authorization: headers.authorization }, body: "not a backup" });
    assert.equal(bad.status, 422);
    assert.match(((await bad.json()) as { error: string }).error, /not a Dohoro backup/);
  });

  it("recovers from a damaged settings file", async () => {
    writeFileSync(join(process.env.DONEONCE_DATA!, "settings.json"), "{ not json");
    const r = await json("GET", "/api/settings");
    assert.equal(r.status, 200);
    assert.equal(r.body.smtp, null);
  });

  it("deletes runs and workflows", async () => {
    await json("POST", `/api/workflows/${workflowId}/actions`, { action: "confirm-review" });
    const input = { recipient: "a@example.com", subject: "S", message: "M", attachment: "INV-1041" };
    const run = (await json("POST", "/api/runs", { workflowId, mode: "single", input, start: false })).body;
    assert.equal((await json("GET", "/api/runs")).body.runs[0].workflowName, "Prepare invoice email");
    assert.equal((await json("DELETE", `/api/runs/${run.runId}`)).status, 200);
    assert.equal((await json("GET", `/api/runs/${run.runId}`)).status, 404);

    const again = (await json("POST", "/api/runs", { workflowId, mode: "single", input, start: false })).body;
    assert.equal((await json("DELETE", `/api/workflows/${workflowId}`)).status, 200);
    assert.equal((await json("GET", `/api/runs/${again.runId}`)).status, 404);
    assert.equal((await json("DELETE", `/api/workflows/${workflowId}`)).status, 404);
  });

  it("works on a phone, and says when something is wrong", async () => {
    const id = (await json("POST", "/api/workflows", JSON.parse(example))).body.workflowIds[0];
    await json("POST", `/api/workflows/${id}/actions`, { action: "confirm-review" });
    await json("POST", "/api/runs", { workflowId: id, mode: "single", start: false, input: { recipient: "a@example.com", subject: "S", message: "M", attachment: "INV-1041" } });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
      await page.goto(`${BASE}/?key=test-token`);
      const crashes: string[] = [];
      page.on("pageerror", (e) => crashes.push(e.message));
      for (const path of ["/", "/teach", "/library", "/runs/new", `/runs/new?workflowId=${id}`, "/runs", "/inbox", "/email", "/settings", `/workflows/${id}`]) {
        await page.goto(BASE + path);
        await page.waitForTimeout(800);
        const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(extra <= 0, `${path} is ${extra}px wider than the screen`);
      }

      await page.goto(`${BASE}/runs/new?workflowId=nope`);
      await page.getByText("Workflow not found").waitFor();

      await page.goto(`${BASE}/runs`);
      page.on("dialog", (d) => void d.accept());
      await page.getByTestId("history-row").first().getByRole("button", { name: "Delete" }).click();
      await page.getByText("No runs yet").waitFor();

      await page.route("**/api/**", (r) => r.abort());
      for (const path of ["/inbox", "/teach", "/runs/new", "/runs", "/email"]) {
        await page.goto(BASE + path);
        await page.getByText("Can’t reach Dohoro. Check that it is still running; this page").waitFor({ timeout: 8000 });
      }
      assert.deepEqual(crashes, []);
    } finally {
      await browser.close();
    }
  });
});
