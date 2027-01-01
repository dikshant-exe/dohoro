import { createHash, randomUUID, randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  batchItems,
  mailboxMessages,
  outbox,
  recordings,
  reviewItems,
  runSteps,
  runs,
  workflowVersions,
  workflows,
} from "@/db/schema";
import type { WorkflowSpec } from "@/lib/workflow/schema";
import { dataDir } from "@/lib/paths";
import { logError } from "@/lib/log";

export const recordingsApi = recordings;

export function hashContent(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
}

/* ------------------------------------------------------------------ recordings */

/**
 * Rewrites the database file so that nothing deleted can still be read in it. Deleting a row, and
 * every earlier change to it, leaves old copies in free space until this is done.
 */
async function scrub() {
  try {
    await db.run(sql`VACUUM`);
  } catch (err) {
    logError("Deleted data will be cleared from the database file at the next deletion", err);
  }
}

export async function createRecording(input: { title: string; startUrl?: string; origin?: string }) {
  const pairingCode = randomBytes(8).toString("hex").toUpperCase();
  const [row] = await db.insert(recordings).values({ ...input, pairingCode }).returning();
  return row!;
}

export async function getRecording(id: string) {
  const [row] = await db.select().from(recordings).where(eq(recordings.id, id)).limit(1);
  return row;
}

export async function appendEvents(id: string, events: unknown[], origin?: string) {
  const rec = await getRecording(id);
  if (!rec) throw new Error("Recording not found");
  if (rec.status !== "recording") throw new Error(`Recording is ${rec.status}; events are not accepted.`);
  const current = (rec.events ?? []) as unknown[];
  await db
    .update(recordings)
    .set({ events: [...current, ...events], origin: origin ?? rec.origin, startUrl: rec.startUrl ?? undefined })
    .where(eq(recordings.id, id));
  return [...current, ...events];
}

export async function controlRecording(id: string, action: "start" | "pause" | "resume" | "stop" | "discard") {
  const rec = await getRecording(id);
  if (!rec) throw new Error("Recording not found");
  const next =
    action === "start" ? "recording"
    : action === "pause" ? "paused"
    : action === "resume" ? "recording"
    : action === "stop" ? "stopped"
    : "discarded";
  const [row] = await db
    .update(recordings)
    .set({ status: next, events: next === "discarded" ? [] : undefined, stoppedAt: action === "stop" || action === "discard" ? new Date() : undefined })
    .where(eq(recordings.id, id))
    .returning();
  // A discarded demonstration keeps nothing of what was typed during it.
  if (next === "discarded") await scrub();
  return row!;
}

export async function removeEvent(id: string, seq: number) {
  const rec = await getRecording(id);
  if (!rec) throw new Error("Recording not found");
  const events = ((rec.events ?? []) as { seq: number }[]).filter((e) => e.seq !== seq);
  await db.update(recordings).set({ events }).where(eq(recordings.id, id));
  await scrub();
  return events;
}

/* -------------------------------------------------------------------- workflows */

export async function createWorkflowFromSpec(spec: WorkflowSpec, opts: { recordingId?: string; note?: string } = {}) {
  // Written together: a crash between them would leave an entry that cannot be opened.
  const id = randomUUID();
  const [[wf]] = await db.batch([
    db
      .insert(workflows)
      .values({ id, name: spec.name, description: spec.description, currentVersion: spec.version, sourceRecordingId: opts.recordingId })
      .returning(),
    db.insert(workflowVersions).values({
      workflowId: id,
      version: spec.version,
      spec: spec as unknown as Record<string, unknown>,
      note: opts.note ?? "Compiled from demonstration",
    }),
  ]);
  return wf!;
}

export async function getWorkflow(id: string) {
  const [wf] = await db.select().from(workflows).where(eq(workflows.id, id)).limit(1);
  return wf;
}

export async function getSpec(workflowId: string, version?: number): Promise<WorkflowSpec | null> {
  const wf = await getWorkflow(workflowId);
  if (!wf) return null;
  const v = version ?? wf.currentVersion;
  const [row] = await db
    .select()
    .from(workflowVersions)
    .where(and(eq(workflowVersions.workflowId, workflowId), eq(workflowVersions.version, v)))
    .limit(1);
  return row ? (row.spec as unknown as WorkflowSpec) : null;
}

export async function listVersions(workflowId: string) {
  return db.select().from(workflowVersions).where(eq(workflowVersions.workflowId, workflowId)).orderBy(workflowVersions.version);
}

/** Persist an edited workflow as a NEW version (repaired/edited workflows are versioned). */
export async function saveSpecVersion(workflowId: string, spec: WorkflowSpec, note: string, opts: { keepReview?: boolean } = {}) {
  const wf = await getWorkflow(workflowId);
  if (!wf) throw new Error("Workflow not found");
  const nextVersion = wf.currentVersion + 1;
  const next: WorkflowSpec = {
    ...spec,
    version: nextVersion,
    // An edited workflow must be reviewed again before it runs.
    provenance: { ...spec.provenance, reviewedAt: opts.keepReview ? spec.provenance.reviewedAt : undefined },
  };
  await db.batch([
    db.insert(workflowVersions).values({ workflowId, version: nextVersion, spec: next as unknown as Record<string, unknown>, note }),
    db.update(workflows).set({ currentVersion: nextVersion, name: next.name, description: next.description, updatedAt: new Date() }).where(eq(workflows.id, workflowId)),
  ]);
  return next;
}

/** Record that the user confirmed the inferred mappings of this exact version. */
export async function confirmReview(workflowId: string) {
  const spec = await getSpec(workflowId);
  if (!spec) throw new Error("Workflow not found");
  const next: WorkflowSpec = {
    ...spec,
    steps: spec.steps.map((s) => (s.ambiguity ? { ...s, ambiguity: { ...s.ambiguity, resolved: true } } : s)),
    provenance: { ...spec.provenance, reviewedAt: new Date().toISOString() },
  };
  await db
    .update(workflowVersions)
    .set({ spec: next as unknown as Record<string, unknown> })
    .where(and(eq(workflowVersions.workflowId, workflowId), eq(workflowVersions.version, next.version)));
  return next;
}

export async function listWorkflows() {
  return db.select().from(workflows).orderBy(desc(workflows.updatedAt));
}

export async function duplicateWorkflow(id: string) {
  const wf = await getWorkflow(id);
  const spec = await getSpec(id);
  if (!wf || !spec) throw new Error("Workflow not found");
  const copy: WorkflowSpec = {
    ...structuredClone(spec),
    id: `wf_${Math.random().toString(36).slice(2, 10)}`,
    version: 1,
    name: `${wf.name} (copy)`,
    provenance: { ...spec.provenance, reviewedAt: undefined, notes: [...spec.provenance.notes, `Duplicated from ${wf.name} v${wf.currentVersion}`] },
  };
  return createWorkflowFromSpec(copy, { note: `Duplicated from ${wf.name} v${wf.currentVersion}` });
}

/* -------------------------------------------------------------------------- runs */

export async function createRun(input: {
  workflowId: string;
  workflowVersion: number;
  mode: "single" | "batch";
  input?: Record<string, unknown>;
  csvName?: string;
  source?: "app" | "mcp" | "schedule";
  agentId?: string;
  status?: string;
}) {
  const [run] = await db.insert(runs).values({ ...input, source: input.source ?? "app" }).returning();
  return run!;
}

export async function getRun(id: string) {
  const [run] = await db.select().from(runs).where(eq(runs.id, id)).limit(1);
  return run;
}

export async function listRuns(limit = 30) {
  return db.select().from(runs).orderBy(desc(runs.createdAt)).limit(limit);
}

export async function patchRun(id: string, patch: Partial<typeof runs.$inferInsert>) {
  const [row] = await db.update(runs).set({ ...patch, updatedAt: new Date() }).where(eq(runs.id, id)).returning();
  return row;
}

export async function listSteps(runId: string, batchItemId?: string) {
  const rows = await db.select().from(runSteps).where(eq(runSteps.runId, runId)).orderBy(runSteps.index);
  return batchItemId ? rows.filter((r) => r.batchItemId === batchItemId) : rows.filter((r) => !r.batchItemId);
}

export async function allSteps(runId: string) {
  const rows = await db.select().from(runSteps).where(eq(runSteps.runId, runId)).orderBy(runSteps.index);
  return rows;
}

export async function createStepRows(runId: string, spec: WorkflowSpec, batchItemId?: string) {
  const active = spec.steps.filter((s) => !s.excluded);
  await db.insert(runSteps).values(
    active.map((s, i) => ({
      runId,
      batchItemId,
      index: i,
      stepId: s.id,
      actionKind: s.kind,
      status: "pending",
      input: {} as Record<string, unknown>,
    })),
  );
}

export async function patchStep(id: string, patch: Partial<typeof runSteps.$inferInsert>) {
  const [row] = await db.update(runSteps).set(patch).where(eq(runSteps.id, id)).returning();
  return row;
}

export async function createBatchItems(
  runId: string,
  items: {
    rowIndex: number;
    rowKey: string;
    input: Record<string, unknown>;
    status: string;
    error?: { code: string; message: string; hint?: string } | null;
  }[],
) {
  // SQLite allows only so many values in one statement, so a long file goes in as several,
  // all or nothing, and the rows come back in the order they were given. A batch, not an open
  // transaction: that would make every other write fail as "locked" until it finished.
  const CHUNK = 250;
  if (!items.length) return [];
  const inserts = [];
  for (let at = 0; at < items.length; at += CHUNK) {
    inserts.push(db.insert(batchItems).values(items.slice(at, at + CHUNK).map((i) => ({ runId, ...i }))).returning());
  }
  const made = await db.batch(inserts as [(typeof inserts)[number], ...typeof inserts]);
  return made.flat();
}

export async function listBatchItems(runId: string) {
  return db.select().from(batchItems).where(eq(batchItems.runId, runId)).orderBy(batchItems.rowIndex);
}

/** The next row to run, without loading the whole list each time. */
export async function nextBatchItem(runId: string, triedInterrupted: Set<string>) {
  const [pending] = await db.select().from(batchItems).where(and(eq(batchItems.runId, runId), eq(batchItems.status, "pending"))).orderBy(batchItems.rowIndex).limit(1);
  const interrupted = (await db.select().from(batchItems).where(and(eq(batchItems.runId, runId), eq(batchItems.status, "interrupted"))).orderBy(batchItems.rowIndex)).find(
    (i) => !triedInterrupted.has(i.id),
  );
  if (pending && interrupted) return interrupted.rowIndex < pending.rowIndex ? interrupted : pending;
  return pending ?? interrupted;
}

/** One row's steps. Loading a large run's whole history for each row gets slower with every row. */
export const itemSteps = (itemId: string) => db.select().from(runSteps).where(eq(runSteps.batchItemId, itemId)).orderBy(runSteps.index);

/** For a large run: the run's own steps, any that failed, and the selected row's. */
export const stepsToShow = (runId: string, itemId: string) =>
  db
    .select()
    .from(runSteps)
    .where(and(eq(runSteps.runId, runId), or(isNull(runSteps.batchItemId), eq(runSteps.batchItemId, itemId), eq(runSteps.status, "failed"))))
    .orderBy(runSteps.index);

export const runSummaries = () => db.select({ id: runs.id, status: runs.status, workflowId: runs.workflowId }).from(runs);

/** Drafts and approvals still waiting for you, ignoring cancelled runs. */
export async function pendingReviewCount() {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(reviewItems)
    .leftJoin(runs, eq(runs.id, reviewItems.runId))
    .where(and(inArray(reviewItems.status, ["pending", "invalidated"]), sql`coalesce(${runs.status}, '') <> 'cancelled'`));
  return Number(row?.n ?? 0);
}

export async function getStep(id: string) {
  const [row] = await db.select().from(runSteps).where(eq(runSteps.id, id)).limit(1);
  return row;
}

/** The drafts and approvals of one row, or of a single run's own steps (null). */
export const reviewsFor = (runId: string, batchItemId: string | null) =>
  db
    .select()
    .from(reviewItems)
    .where(batchItemId ? eq(reviewItems.batchItemId, batchItemId) : and(eq(reviewItems.runId, runId), isNull(reviewItems.batchItemId)))
    .orderBy(reviewItems.createdAt);

export async function patchBatchItem(id: string, patch: Partial<typeof batchItems.$inferInsert>) {
  const [row] = await db.update(batchItems).set(patch).where(eq(batchItems.id, id)).returning();
  return row;
}

/* ----------------------------------------------------------------------- reviews */

/** True once a run has done, or is doing, the step an approval was asked for. */
export async function stepCarriedOut(runId: string, batchItemId: string | null, stepId: string) {
  const [row] = await db
    .select({ id: runSteps.id })
    .from(runSteps)
    .where(and(eq(runSteps.runId, runId), batchItemId ? eq(runSteps.batchItemId, batchItemId) : isNull(runSteps.batchItemId), eq(runSteps.stepId, stepId), inArray(runSteps.status, ["running", "completed", "uncertain"])))
    .limit(1);
  return Boolean(row);
}

export async function createReview(input: {
  runId: string;
  batchItemId?: string;
  kind: string;
  title: string;
  recipient?: string;
  payload: Record<string, unknown>;
}) {
  const contentHash = hashContent({
    to: input.recipient ?? null,
    subject: input.payload.subject ?? null,
    body: input.payload.body ?? null,
    attachments: input.payload.attachments ?? null,
  });
  const [row] = await db
    .insert(reviewItems)
    .values({ ...input, contentHash, status: "pending" })
    .returning();
  return row!;
}

export async function listReviews(runId?: string) {
  const rows = runId
    ? await db.select().from(reviewItems).where(eq(reviewItems.runId, runId)).orderBy(reviewItems.createdAt)
    : await db.select().from(reviewItems).orderBy(desc(reviewItems.createdAt));
  return rows;
}

export async function getReview(id: string) {
  const [row] = await db.select().from(reviewItems).where(eq(reviewItems.id, id)).limit(1);
  return row;
}

/**
 * Approval binds to the exact content hash that was reviewed.
 * Editing the payload recomputes the hash and invalidates any prior approval.
 */
/** Remembers which exact file was attached when the draft was approved. It is not part of the content hash. */
export async function recordApprovedFile(id: string, fileHash: string | null) {
  const row = await getReview(id);
  if (!row) return;
  await db.update(reviewItems).set({ payload: { ...(row.payload as Record<string, unknown>), approvedFileHash: fileHash } }).where(eq(reviewItems.id, id));
}

export async function decideReview(id: string, decision: "approve" | "reject" | "edit", payload?: Record<string, unknown>) {
  const row = await getReview(id);
  if (!row) throw new Error("Review item not found");
  if (row.payload.sentAt) throw new Error("This email was already sent, so it can no longer change.");
  if (decision === "reject" && row.payload.deliveredAt) throw new Error("This draft was already delivered, so there is nothing left to reject.");
  if (decision === "edit") {
    if (!payload) throw new Error("Edited payload required");
    if (typeof payload.subject !== "string" || typeof payload.body !== "string") throw new Error("An edit needs a subject and a body.");
    // Only the words can change. The recipient, the attachments and where the draft lives stay as prepared.
    const next: Record<string, unknown> = { ...row.payload, subject: payload.subject, body: payload.body };
    delete next.approvedFileHash;
    delete next.deliveredAt; // the new words have not been delivered
    const contentHash = hashContent({
      to: row.recipient ?? null,
      subject: next.subject ?? null,
      body: next.body ?? null,
      attachments: next.attachments ?? null,
    });
    const [updated] = await db
      .update(reviewItems)
      .set({ payload: next, contentHash, status: "pending", approvedHash: null, decidedAt: null })
      .where(eq(reviewItems.id, id))
      .returning();
    return updated!;
  }
  const now = new Date();
  const [updated] = await db
    .update(reviewItems)
    .set(
      decision === "approve"
        ? { status: "approved", approvedHash: row.contentHash, decidedAt: now }
        : { status: "rejected", approvedHash: null, decidedAt: now },
    )
    .where(eq(reviewItems.id, id))
    .returning();
  return updated!;
}

/** Remember that a draft left the review inbox, so it is never delivered or changed again. */
export async function markReview(id: string, mark: { deliveredAt: string } | { sentAt: string }) {
  const row = await getReview(id);
  if (row) await db.update(reviewItems).set({ payload: { ...row.payload, ...mark } }).where(eq(reviewItems.id, id));
}

export async function listReviewsNeedingAction() {
  const rows = await db.select().from(reviewItems).orderBy(desc(reviewItems.createdAt));
  const cancelled = new Set((await db.select({ id: runs.id }).from(runs).where(eq(runs.status, "cancelled"))).map((r) => r.id));
  return rows.filter((r) => !cancelled.has(r.runId) && (r.status === "pending" || r.status === "invalidated"));
}

/* ---------------------------------------------------------------------- mailbox */

export async function createDraftMessage(input: {
  runId?: string;
  to: string;
  subject: string;
  body: string;
  attachments: { id: string; label: string }[];
}) {
  const [row] = await db.insert(mailboxMessages).values({ ...input, direction: "draft", simulation: true }).returning();
  return row!;
}

export async function listMailbox() {
  return db.select().from(mailboxMessages).orderBy(desc(mailboxMessages.createdAt)).limit(200);
}

export async function markMessageSent(id: string, approved: { subject?: string; body?: string } = {}) {
  const [row] = await db
    .update(mailboxMessages)
    .set({ direction: "sent", sentAt: new Date(), subject: approved.subject, body: approved.body })
    .where(eq(mailboxMessages.id, id))
    .returning();
  return row;
}

/** Used to reconcile an ambiguous external effect before any retry. */
export async function findMatchingDraft(to: string, subject: string, body: string, since?: Date) {
  const rows = await db.select().from(mailboxMessages).where(eq(mailboxMessages.direction, "draft")).orderBy(desc(mailboxMessages.createdAt));
  return rows.find((m) => m.to === to && m.subject === subject && m.body === body && (!since || m.createdAt >= since));
}

/* ---------------------------------------------------------------------- deleting */

export async function deleteRun(id: string) {
  const left = await removeRun(id);
  await scrub();
  if (left) throw new Error("The run was deleted, but some of its downloaded files are still in use. They are removed by Erase my data.");
}

/** Returns true if some downloaded files could not be removed. */
async function removeRun(id: string) {
  // Emails from this run that have not gone must not go after it is deleted.
  const drafts = (await db.select({ id: reviewItems.id }).from(reviewItems).where(eq(reviewItems.runId, id))).map((r) => r.id);
  if (drafts.length) await db.delete(outbox).where(and(inArray(outbox.reviewId, drafts), inArray(outbox.status, ["draft", "approved", "failed"])));
  await db.delete(reviewItems).where(eq(reviewItems.runId, id));
  await db.delete(runSteps).where(eq(runSteps.runId, id));
  await db.delete(batchItems).where(eq(batchItems.runId, id));
  await db.delete(runs).where(eq(runs.id, id));
  // Files the run downloaded from websites go with it.
  try {
    rmSync(join(dataDir("runs"), id), { recursive: true, force: true, maxRetries: 5 });
  } catch (err) {
    logError("delete run files", err);
    return true;
  }
  return false;
}

/** Removes the workflow, its versions and its run history. */
export async function deleteWorkflow(id: string) {
  for (const run of await db.select().from(runs).where(eq(runs.workflowId, id))) await removeRun(run.id);
  const [wf] = await db.select().from(workflows).where(eq(workflows.id, id)).limit(1);
  await db.delete(workflowVersions).where(eq(workflowVersions.workflowId, id));
  await db.delete(workflows).where(eq(workflows.id, id));
  // The demonstration it was taught from holds the values typed then. It goes unless another workflow came from it.
  const from = wf?.sourceRecordingId;
  if (from && !(await db.select({ id: workflows.id }).from(workflows).where(eq(workflows.sourceRecordingId, from)).limit(1)).length) {
    await db.delete(recordings).where(eq(recordings.id, from));
  }
  await scrub();
}

export async function runIdsFor(workflowId: string) {
  return (await db.select({ id: runs.id }).from(runs).where(eq(runs.workflowId, workflowId))).map((r) => r.id);
}
