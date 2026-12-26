/** Repeating a workflow, and erasing everything. Needs the app on 127.0.0.1:3100. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const BASE = "http://127.0.0.1:3100";
const headers = { "content-type": "application/json", authorization: "Bearer test-token" };
const api = async (path: string, body?: unknown) => {
  const res = await fetch(BASE + path, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as any };
};

describe("repeat and erase", { timeout: 200_000 }, () => {
  let id = "";

  it("will not repeat a workflow nobody reviewed", async () => {
    const made = await api("/api/workflows", {
      schemaVersion: 1, id: "s", version: 1, name: "Open the sample portal", allowedOrigins: [`${BASE}/portal`], inputs: [],
      steps: [{ id: "1", kind: "navigate", label: "Open", locators: [{ strategy: "url", value: `${BASE}/portal`, weight: 90, rationale: "t" }] }],
      provenance: { notes: [] },
    });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    id = made.json.workflowId;
    assert.equal((await api(`/api/workflows/${id}/schedule`, { every: "day", time: "09:00" })).status, 409);
    await api(`/api/workflows/${id}/actions`, { action: "confirm-review" });
    assert.equal((await api(`/api/workflows/${id}/schedule`, { every: "day", time: "25:99" })).status, 422);
  });

  it("starts by itself when the time comes, once", async () => {
    const soon = new Date(Date.now() + 60_000);
    const time = `${String(soon.getHours()).padStart(2, "0")}:${String(soon.getMinutes()).padStart(2, "0")}`;
    assert.equal((await api(`/api/workflows/${id}/schedule`, { every: "day", time })).status, 200);
    const scheduled = async () => (await api("/api/runs")).json.runs.filter((r: any) => r.source === "schedule");
    assert.equal((await scheduled()).length, 0, "not before its time");
    for (let i = 0; i < 130 && !(await scheduled()).length; i++) await new Promise((r) => setTimeout(r, 1000));
    await new Promise((r) => setTimeout(r, 35_000)); // one more check must not start another
    const runs = await scheduled();
    assert.equal(runs.length, 1);
    assert.equal(runs[0].status, "completed", JSON.stringify(runs[0]));
  });

  it("erases everything only when asked properly", async () => {
    await api("/api/settings", { doNotEmail: "a@b.co" });
    assert.equal((await api("/api/erase", { confirm: "yes" })).status, 400);
    // A restore that was uploaded and is waiting is a copy of your data too. It goes without complaint,
    // which on Windows needs every database that was checked to have been let go.
    const backup = await (await fetch(`${BASE}/api/backup`, { headers: { authorization: "Bearer test-token" } })).arrayBuffer();
    assert.equal((await fetch(`${BASE}/api/backup`, { method: "POST", headers: { authorization: "Bearer test-token" }, body: backup })).status, 200);
    // A full copy left by an interrupted backup must go too. The sign-in key must stay.
    const data = process.env.DONEONCE_DATA!;
    writeFileSync(join(data, "backup-0b6f0e3a-1111-4222-8333-944444444444.db"), "copy");
    writeFileSync(join(data, "access-token"), "key");
    const erased = await api("/api/erase", { confirm: "ERASE" });
    assert.equal(erased.status, 200, JSON.stringify(erased.json));
    assert.deepEqual(readdirSync(data).filter((n) => n.startsWith("backup-") || n.startsWith("restore-pending")), []);
    assert.equal(readFileSync(join(data, "access-token"), "utf8"), "key");
    assert.deepEqual((await api("/api/runs")).json.runs, []);
    assert.deepEqual((await api("/api/settings")).json.doNotEmail, []);
    assert.equal((await api(`/api/workflows/${id}`)).status, 404);
    assert.equal((await api("/api/health")).json.ok, true, "still works afterwards");
  });
});

describe("example packages", { timeout: 120_000 }, () => {
  it("the read-only example runs on this app's own sample portal and returns the client name", async () => {
    const imported = await api("/api/workflows", JSON.parse(readFileSync("examples/read-client.dohoro.json", "utf8")));
    assert.equal(imported.status, 200, JSON.stringify(imported.json));
    const id = imported.json.workflowIds[0];
    await api(`/api/workflows/${id}/actions`, { action: "confirm-review" });
    const run = await api("/api/runs", { workflowId: id, mode: "single", input: { client: "Aurora Bakery" } });
    assert.equal(run.status, 200, JSON.stringify(run.json));
    const runId = run.json.id ?? run.json.runId ?? run.json.run?.id;
    let last: any;
    for (let i = 0; i < 60; i++) {
      last = (await api(`/api/runs/${runId}`)).json;
      if (["completed", "failed"].includes((last.run ?? last).status)) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.equal((last.run ?? last).status, "completed", JSON.stringify(last).slice(0, 600));
    assert.match(JSON.stringify(last), /Aurora Bakery/);
  });
});
