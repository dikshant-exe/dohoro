/** What happens to drafts, rows and runs after you decide. Against the real app and sample portal. */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { SAMPLE_CSV } from "../src/lib/portal/data";

const BASE = "http://127.0.0.1:3100";
const api = async (path: string, body?: unknown) => {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", authorization: "Bearer test-token" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as any };
};

let workflowId = "";
async function batch() {
  const pre = await api("/api/preflight", { workflowId, csv: SAMPLE_CSV });
  const made = await api("/api/runs", { workflowId, mode: "batch", csv: SAMPLE_CSV, mapping: pre.json.mapping, start: true });
  for (let i = 0; i < 180; i++) {
    const state = await read(made.json.runId);
    if (!["queued", "running"].includes(state.run.status)) return state;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("The run did not finish");
}
const read = async (id: string) => (await api(`/api/runs/${id}`)).json;
const count = (items: any[], status: string) => items.filter((i) => i.status === status).length;

describe("decisions on drafts", { timeout: 400_000 }, () => {
  before(async () => {
    const pkg = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
    workflowId = (await api("/api/workflows", pkg)).json.workflowIds[0];
    await api(`/api/workflows/${workflowId}/actions`, { action: "confirm-review" });
  });

  it("cancelling a running batch leaves no row or step waiting to happen", async () => {
    const pre = await api("/api/preflight", { workflowId, csv: SAMPLE_CSV });
    const made = await api("/api/runs", { workflowId, mode: "batch", csv: SAMPLE_CSV, mapping: pre.json.mapping, start: true });
    const id = made.json.runId;
    let state = await read(id);
    for (let i = 0; i < 100 && !count(state.items, "running"); i++) {
      await new Promise((r) => setTimeout(r, 100));
      state = await read(id);
    }
    assert.equal(count(state.items, "running"), 1, "cancel while a row is in hand");
    assert.equal((await api(`/api/runs/${id}/control`, { action: "cancel" })).status, 200);
    // Longer than the three seconds after which the browser is closed under the step.
    await new Promise((r) => setTimeout(r, 6000));
    state = await read(id);
    assert.equal(state.run.status, "cancelled");
    assert.equal(count(state.items, "pending") + count(state.items, "running") + count(state.items, "interrupted"), 0);
    assert.deepEqual(state.steps.filter((s: any) => ["pending", "running", "awaiting-review"].includes(s.status)), []);
  });

  it("a resume pressed while the run is still stopping is not lost", async () => {
    const input = { recipient: "hello@blueridge.example", subject: "Quick resume", message: "m", attachment: "INV-1042" };
    for (const gap of [0, 100, 400]) {
      const id = (await api("/api/runs", { workflowId, mode: "single", input, start: true })).json.runId;
      assert.equal((await api(`/api/runs/${id}/control`, { action: "pause" })).status, 200);
      await new Promise((r) => setTimeout(r, gap));
      assert.equal((await api(`/api/runs/${id}/control`, { action: "resume" })).status, 200);
      let status = "";
      for (let i = 0; i < 80 && status !== "awaiting-review"; i++) {
        await new Promise((r) => setTimeout(r, 500));
        status = (await read(id)).run.status;
      }
      assert.equal(status, "awaiting-review", `resume ${gap} ms after pause`);
    }
  });

  it("an edit changes only the words: the attachment and recipient stay", async () => {
    const { reviews, run } = await batch();
    const draft = reviews[0];
    // Exactly what the review screen sends.
    const edited = await api(`/api/inbox/${draft.id}`, { action: "edit", payload: { subject: "New subject", body: "New body" } });
    assert.equal(edited.status, 200, JSON.stringify(edited.json));
    const after = edited.json.review.payload;
    assert.equal(after.subject, "New subject");
    assert.deepEqual(after.attachments, draft.payload.attachments);
    assert.equal(after.to, draft.payload.to);
    assert.equal(after.mailboxId, draft.payload.mailboxId);
    assert.equal((await api(`/api/inbox/${draft.id}`, { action: "edit", payload: {} })).status, 400);
    assert.equal((await read(run.id)).run.status, "awaiting-review");
  });

  it("rejecting every draft ends the run as rejected, not waiting forever", async () => {
    const { reviews, run } = await batch();
    for (const r of reviews) await api(`/api/inbox/${r.id}`, { action: "reject" });
    const state = await read(run.id);
    // The sample file also has three rows blocked by their data.
    assert.equal(count(state.items, "rejected"), 3);
    assert.equal(state.run.status, "needs-attention");
    assert.match(state.run.error.message, /3 rejected by you/);
  });

  it("delivering everything does not call a run with blocked rows completed, and delivers once", async () => {
    const { reviews, run } = await batch();
    for (const r of reviews) {
      await api(`/api/inbox/${r.id}`, { action: "approve" });
      assert.equal((await api(`/api/inbox/${r.id}/deliver`, {})).status, 200);
    }
    const state = await read(run.id);
    assert.equal(count(state.items, "completed"), 3);
    assert.equal(state.run.status, "needs-attention");
    assert.equal(state.run.error.code, "partial-failure");
    assert.equal((await api(`/api/inbox/${reviews[0].id}/deliver`, {})).status, 409);
    assert.equal((await api(`/api/inbox/${reviews[0].id}`, { action: "reject" })).status, 400);
  });

  it("nothing from a cancelled run can be approved, delivered or resumed", async () => {
    const { reviews, run } = await batch();
    const draft = reviews[0];
    await api(`/api/inbox/${draft.id}`, { action: "approve" });
    await api(`/api/runs/${run.id}/control`, { action: "cancel" });
    assert.equal((await api(`/api/inbox/${draft.id}/deliver`, {})).status, 409);
    assert.equal((await api(`/api/inbox/${draft.id}/send`, {})).status, 409);
    assert.equal((await api(`/api/inbox/${reviews[1].id}`, { action: "approve" })).status, 409);
    assert.equal((await api(`/api/runs/${run.id}/control`, { action: "resume" })).status, 409);
    assert.equal((await read(run.id)).run.status, "cancelled");
  });

  it("cancelling marks waiting rows cancelled, and rerunning one does not revive the run", async () => {
    const { run } = await batch();
    await api(`/api/runs/${run.id}/control`, { action: "cancel" });
    const state = await read(run.id);
    assert.equal(count(state.items, "awaiting-review"), 0);
    const row = state.items.find((i: any) => i.status === "cancelled");
    assert.ok(row);
    assert.equal((await api(`/api/runs/${run.id}/items/${row.id}`, { action: "retry" })).status, 409);
    assert.equal((await api(`/api/runs/${run.id}/items`, { itemIds: [row.id] })).status, 409);
    assert.equal((await read(run.id)).run.status, "cancelled");
  });

  it("a finished run cannot be paused or cancelled afterwards", async () => {
    const { reviews, run } = await batch();
    for (const r of reviews) await api(`/api/inbox/${r.id}`, { action: "reject" });
    const before = (await read(run.id)).run.status;
    for (const action of ["pause"]) assert.equal((await api(`/api/runs/${run.id}/control`, { action })).status, 409);
    assert.equal((await read(run.id)).run.status, before);
    const single = await api("/api/runs", { workflowId, mode: "batch", csv: "client,email\nX,bad\n" });
    for (const action of ["pause", "cancel", "resume"]) assert.equal((await api(`/api/runs/${single.json.runId}/control`, { action })).status, 409, action);
    assert.equal((await read(single.json.runId)).run.status, "preflight-blocked");
  });
});
