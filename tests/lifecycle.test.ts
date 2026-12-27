/** A run that is paused, cancelled, deleted or cut off, and what may still happen afterwards. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { SMTPServer } from "smtp-server";

const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
process.env.DONEONCE_DATA = dir;
process.env.DONEONCE_DB = join(dir, "doneonce.db");

const spec = { schemaVersion: 1, id: "w", version: 1, name: "W", description: "", allowedOrigins: ["http://127.0.0.1:3100"], inputs: [], steps: [{ id: "a", kind: "click", label: "Send", sideEffect: "external-write", approval: true, locators: [{ strategy: "text", value: "Send" }] }] };

async function load() {
  const { db } = await import("../src/db");
  const schema = await import("../src/db/schema");
  const store = await import("../src/lib/store");
  const runner = await import("../src/lib/runtime/runner");
  const outbox = await import("../src/lib/email/outbox");
  const inbox = await import("../src/app/api/inbox/[id]/route");
  return { db, schema, store, runner, outbox, inbox };
}

let workflowId = "";
before(async () => {
  const { db } = await import("../src/db");
  const { migrate } = await import("drizzle-orm/libsql/migrator");
  await migrate(db, { migrationsFolder: "drizzle" });
  const { createWorkflowFromSpec } = await import("../src/lib/store");
  const { validateSpec } = await import("../src/lib/workflow/schema");
  const c = validateSpec(spec);
  if (!c.ok) throw new Error(c.errors.join("; "));
  workflowId = (await createWorkflowFromSpec(c.spec, { note: "t" }))!.id;
});

/** A list run of two rows, the first waiting for a yes, in the given state. */
async function waitingRun(status: string, rowTwo = "pending") {
  const { db, schema, store } = await load();
  const { eq } = await import("drizzle-orm");
  const run = await store.createRun({ workflowId, workflowVersion: 1, mode: "batch", input: {} });
  await db.update(schema.runs).set({ status, startedAt: new Date() }).where(eq(schema.runs.id, run.id));
  const [one, two] = await store.createBatchItems(run.id, [{ rowIndex: 0, rowKey: "1", input: {}, status: "awaiting-review" }, { rowIndex: 1, rowKey: "2", input: {}, status: rowTwo }]);
  const review = await store.createReview({ runId: run.id, batchItemId: one!.id, kind: "structured-change", title: "Press Send", payload: {} });
  return { id: run.id, one: one!.id, two: two!.id, review: review!.id };
}
const statusOf = async (id: string) => (await (await load()).store.getRun(id))!.status;
const itemsOf = async (id: string) => (await (await load()).store.listBatchItems(id)).map((i) => i.status);
async function decide(review: string, action: string) {
  const { inbox } = await load();
  return inbox.POST(new Request("http://127.0.0.1/api", { method: "POST", body: JSON.stringify({ action }) }), { params: Promise.resolve({ id: review }) });
}
async function queued(reviewId: string | null, status = "approved") {
  const { db, schema } = await load();
  const [row] = await db.insert(schema.outbox).values({ to: "a@example.com", subject: "S", body: "B", attachment: null, reviewId, contentHash: "h", approvedHash: "h", status }).returning();
  return row!.id;
}
const outboxIds = async () => (await (await load()).db.select().from((await load()).schema.outbox)).map((r) => r.id);

describe("runs and what waits on them", () => {
  it("does not let an answer to one row call off a pause", async () => {
    const run = await waitingRun("paused");
    assert.equal((await decide(run.review, "approve")).status, 200);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await statusOf(run.id), "paused");
    assert.deepEqual(await itemsOf(run.id), ["pending", "pending"]);
  });

  it("refuses a Reject on a cancelled run, so it stays cancelled", async () => {
    const { runner } = await load();
    const run = await waitingRun("awaiting-review");
    await runner.controlRun(run.id, "cancel");
    assert.equal((await decide(run.review, "reject")).status, 409);
    assert.equal(await statusOf(run.id), "cancelled");
  });

  it("recovers a run left queued after it had started, with a row still marked running", async () => {
    const { runner } = await load();
    const run = await waitingRun("queued", "running");
    assert.ok((await runner.reconcileInterruptedRuns()).includes(run.id));
    assert.equal(await statusOf(run.id), "interrupted");
    assert.deepEqual(await itemsOf(run.id), ["awaiting-review", "interrupted"]);
  });

  it("drops a queued email when its run is cancelled or deleted, and keeps one that was sent", async () => {
    const { runner, store } = await load();
    for (const end of ["cancel", "delete"]) {
      const run = await waitingRun("awaiting-review");
      const waiting = await queued(run.review);
      const other = await store.createReview({ runId: run.id, kind: "email-draft", title: "Sent", payload: {} });
      const sent = await queued(other!.id, "sent");
      if (end === "cancel") await runner.controlRun(run.id, "cancel");
      else await store.deleteRun(run.id);
      const left = await outboxIds();
      assert.ok(!left.includes(waiting), end);
      assert.ok(left.includes(sent), end);
    }
  });

  it("does not leave an inbox email queued after Dohoro stopped before sending it", async () => {
    const { outbox } = await load();
    const fromInbox = await queued("some-review");
    const fromEmailPage = await queued(null);
    await outbox.recoverOutbox();
    const left = await outboxIds();
    assert.ok(!left.includes(fromInbox));
    assert.ok(left.includes(fromEmailPage), "a list you approved yourself stays");
  });

  it("stops a send when the mail server goes away, and calls nothing uncertain", async () => {
    const { db, schema, outbox } = await load();
    const { writeSettings } = await import("../src/lib/settings");
    await db.delete(schema.outbox);
    // Lets the sign-in check in, then accepts no more connections.
    const server: SMTPServer = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS", "AUTH"], onConnect: (_session, done) => { server.server.close(); done(); } });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.server.address() as { port: number }).port;
    writeSettings({ smtp: { host: "127.0.0.1", port, secure: false, user: "", password: "", fromName: "S", fromAddress: "s@example.com" } });
    for (let i = 0; i < 3; i++) await queued(null);
    const { messageHash } = outbox;
    await db.update(schema.outbox).set({ approvedHash: messageHash({ to: "a@example.com", subject: "S", body: "B", attachment: null }) });
    await outbox.sendApproved();
    const rows = await db.select().from(schema.outbox);
    assert.deepEqual(rows.map((r) => r.status), ["approved", "approved", "approved"]);
    assert.equal(rows.filter((r) => /could not be reached/.test(r.error ?? "")).length, 1, "it stopped at the first");
  });
});
