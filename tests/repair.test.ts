/** What the repair route may and may not change. Against the real app and sample portal. */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { createClient } from "@libsql/client";
import { SAMPLE_CSV } from "../src/lib/portal/data";

const BASE = "http://127.0.0.1:3100";
const api = async (path: string, body?: unknown) => {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", authorization: "Bearer test-token" },
    body: body ? JSON.stringify(body) : undefined,
  }).catch((err: Error & { cause?: unknown }) => {
    // "fetch failed" alone says nothing about why.
    throw new Error(`${body ? "POST" : "GET"} ${path}: ${err.message}: ${String(err.cause)}`, { cause: err });
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as any };
};
const read = async (id: string) => (await api(`/api/runs/${id}`)).json;
const repair = (id: string, body: unknown) => api(`/api/runs/${id}/repair`, body);
const db = async (sql: string, args: string[]) => {
  const client = createClient({ url: `file:${process.env.DONEONCE_DATA}/doneonce.db` });
  await client.execute({ sql, args });
  client.close();
};
const version = async () => (await api(`/api/workflows/${workflowId}`)).json.workflow.currentVersion;

async function settled(id: string) {
  for (let i = 0; i < 240; i++) {
    const state = await read(id);
    if (!["queued", "running"].includes(state.run.status)) {
      // The row statuses are written just before the run's; give the executor time to leave.
      await new Promise((r) => setTimeout(r, 1000));
      return read(id);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("The run did not settle");
}

let workflowId = "";
/** A run stopped because a target on the page changed. */
async function broken(mode: "single" | "batch" = "single") {
  const input = { recipient: "finance@everlinemedia.example", subject: "Repair", message: "Repair", attachment: "INV-1045" };
  const body = mode === "single" ? { input } : { csv: SAMPLE_CSV, mapping: (await api("/api/preflight", { workflowId, csv: SAMPLE_CSV })).json.mapping };
  const made = await api("/api/runs", { workflowId, mode, simulate: "changed", start: true, ...body });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const state = await settled(made.json.runId);
  assert.equal(state.run.status, "paused", JSON.stringify(state.run.error));
  const failed = state.steps.find((s: any) => s.status === "failed");
  assert.equal(failed.error.code, "locator-not-found");
  return { id: made.json.runId as string, state, failed };
}

describe("repairing a run", { timeout: 600_000 }, () => {
  before(async () => {
    const pkg = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
    workflowId = (await api("/api/workflows", pkg)).json.workflowIds[0];
    await api(`/api/workflows/${workflowId}/actions`, { action: "confirm-review" });
  });

  it("refuses every action on a run that is finished or still going, and changes nothing", async () => {
    const { id, failed } = await broken();
    const before = { version: await version(), steps: (await read(id)).steps };
    const locator = { strategy: "text", value: "anything" };
    for (const status of ["completed", "rejected", "preflight-blocked", "cancelled", "queued", "running"]) {
      await db("UPDATE runs SET status = ? WHERE id = ?", [status, id]);
      for (const body of [{ action: "skip" }, { action: "replace", locator }, { action: "cancel" }]) {
        const res = await repair(id, { stepId: failed.stepId, ...body });
        assert.equal(res.status, 409, `${status} ${body.action}: ${res.status} ${JSON.stringify(res.json)}`);
      }
      const after = await read(id);
      assert.equal(after.run.status, status);
      assert.deepEqual(after.steps, before.steps, `${status}: steps untouched`);
    }
    assert.equal(await version(), before.version);
  });

  it("cancelling a failed run through repair is refused, not a server error", async () => {
    const { id, failed } = await broken();
    await db("UPDATE runs SET status = ? WHERE id = ?", ["failed", id]);
    assert.equal((await repair(id, { stepId: failed.stepId, action: "cancel" })).status, 409);
    assert.equal((await read(id)).run.status, "failed");
  });

  it("only a step that failed can be skipped or replaced", async () => {
    const { id, state, failed } = await broken();
    const done = state.steps.find((s: any) => s.status === "completed");
    const waiting = state.steps.find((s: any) => s.status === "pending");
    for (const step of [done, waiting]) {
      assert.equal((await repair(id, { stepId: step.stepId, action: "skip" })).status, 409, step.status);
      assert.equal((await repair(id, { stepId: step.stepId, action: "replace", locator: { strategy: "text", value: "x" } })).status, 409, step.status);
    }
    assert.equal((await repair(id, { stepId: "no-such-step", action: "skip" })).status, 404);
    assert.equal((await repair(id, { stepId: failed.stepId, action: "delete" })).status, 400);
    assert.equal((await repair(id, { action: "skip" })).status, 400);
    assert.equal((await repair("no-such-run", { stepId: failed.stepId, action: "skip" })).status, 404);
    assert.deepEqual((await read(id)).steps, state.steps);
  });

  it("skipping a failed step lets a list carry on with that row", async () => {
    const { id, failed } = await broken("batch");
    const before = await read(id);
    const later = before.steps.filter((s: any) => s.batchItemId === failed.batchItemId && s.index > failed.index);
    assert.ok(later.length, "the row has steps after the failed one");
    assert.equal((await repair(id, { stepId: failed.stepId, action: "skip" })).status, 200);
    const after = await settled(id);
    const rows = after.steps.filter((s: any) => s.batchItemId === failed.batchItemId);
    assert.equal(rows.find((s: any) => s.id === failed.id).status, "skipped");
    assert.ok(rows.find((s: any) => s.id === later[0].id).status !== "pending", "the next step of that row was tried");
  });

  it("cancel through repair closes a paused list", async () => {
    const { id, failed } = await broken("batch");
    assert.equal((await repair(id, { stepId: failed.stepId, action: "cancel" })).status, 200);
    const state = await read(id);
    assert.equal(state.run.status, "cancelled");
    assert.equal(state.items.filter((i: any) => ["pending", "running", "interrupted"].includes(i.status)).length, 0);
  });
});
