import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { randomUUID } from "node:crypto";

const id = () => text("id").primaryKey().$defaultFn(() => randomUUID());
const time = (name: string) => integer(name, { mode: "timestamp_ms" });
const now = (name: string) => time(name).notNull().$defaultFn(() => new Date());

/** Recording session produced by the recorder (extension or in-app recorder). */
export const recordings = sqliteTable("recordings", {
  id: id(),
  status: text("status").notNull().default("recording"), // recording | paused | stopped | discarded
  title: text("title").notNull().default("Untitled demonstration"),
  startUrl: text("start_url"),
  pairingCode: text("pairing_code").notNull(),
  origin: text("origin"),
  events: text("events", { mode: "json" }).$type<unknown[]>().notNull().$defaultFn(() => []),
  createdAt: now("created_at"),
  stoppedAt: time("stopped_at"),
}, (t) => [
  index("recordings_pairing").on(t.pairingCode, t.status),
]);

/** Versioned, declarative workflow definitions. */
export const workflows = sqliteTable("workflows", {
  id: id(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  currentVersion: integer("current_version").notNull().default(1),
  sourceRecordingId: text("source_recording_id"),
  createdAt: now("created_at"),
  updatedAt: now("updated_at"),
});

export const workflowVersions = sqliteTable("workflow_versions", {
  id: id(),
  workflowId: text("workflow_id")
    .notNull()
    .references(() => workflows.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  spec: text("spec", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  note: text("note").notNull().default(""),
  createdAt: now("created_at"),
}, (t) => [
  index("workflow_versions_workflow").on(t.workflowId),
]);

export const runs = sqliteTable("runs", {
  id: id(),
  workflowId: text("workflow_id").notNull(),
  workflowVersion: integer("workflow_version").notNull(),
  mode: text("mode").notNull().default("single"), // single | batch
  status: text("status").notNull().default("queued"),
  // queued | preflight-blocked | running | paused | awaiting-review | completed | failed | cancelled | interrupted
  source: text("source").notNull().default("app"), // app | mcp
  agentId: text("agent_id"), // the outside agent that prepared it, if any
  input: text("input", { mode: "json" }).$type<Record<string, unknown>>().notNull().$defaultFn(() => ({})),
  csvName: text("csv_name"),
  error: text("error", { mode: "json" }).$type<{ code: string; message: string; hint?: string } | null>(),
  createdAt: now("created_at"),
  startedAt: time("started_at"),
  finishedAt: time("finished_at"),
  updatedAt: now("updated_at"),
}, (t) => [
  index("runs_status").on(t.status),
  index("runs_workflow").on(t.workflowId),
  index("runs_created").on(t.createdAt),
]);

/** Checkpointed step executions for single runs (and per-item steps for batch). */
export const runSteps = sqliteTable("run_steps", {
  id: id(),
  runId: text("run_id")
    .notNull()
    .references(() => runs.id, { onDelete: "cascade" }),
  batchItemId: text("batch_item_id"),
  index: integer("index").notNull(),
  stepId: text("step_id").notNull(),
  actionKind: text("action_kind").notNull(),
  status: text("status").notNull().default("pending"),
  // pending | running | completed | failed | skipped | awaiting-review | uncertain | cancelled
  attempts: integer("attempts").notNull().default(0),
  input: text("input", { mode: "json" }).$type<Record<string, unknown>>().notNull().$defaultFn(() => ({})),
  output: text("output", { mode: "json" }).$type<Record<string, unknown> | null>(),
  error: text("error", { mode: "json" }).$type<{ code: string; message: string; hint?: string; evidence?: unknown } | null>(),
  evidence: text("evidence", { mode: "json" }).$type<Record<string, unknown> | null>(),
  startedAt: time("started_at"),
  finishedAt: time("finished_at"),
}, (t) => [
  index("run_steps_run").on(t.runId),
  index("run_steps_item").on(t.batchItemId),
]);

export const batchItems = sqliteTable("batch_items", {
  id: id(),
  runId: text("run_id")
    .notNull().references(() => runs.id, { onDelete: "cascade" }),
  rowIndex: integer("row_index").notNull(),
  rowKey: text("row_key"),           // user-visible duplicate key
  status: text("status").notNull().default("pending"),
  // pending | blocked | running | completed | failed | awaiting-review | cancelled | interrupted
  input: text("input", { mode: "json" }).$type<Record<string, unknown>>().notNull().$defaultFn(() => ({})),
  output: text("output", { mode: "json" }).$type<Record<string, unknown> | null>(),
  error: text("error", { mode: "json" }).$type<{ code: string; message: string; hint?: string } | null>(),
  createdAt: now("created_at"),
  finishedAt: time("finished_at"),
}, (t) => [
  index("batch_items_run").on(t.runId, t.status),
]);

/** Approval records bound to an exact content hash. */
export const reviewItems = sqliteTable("review_items", {
  id: id(),
  runId: text("run_id")
    .notNull().references(() => runs.id, { onDelete: "cascade" }),
  batchItemId: text("batch_item_id"),
  kind: text("kind").notNull(),          // message-draft | file | structured-change
  title: text("title").notNull(),
  recipient: text("recipient"),
  payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  contentHash: text("content_hash").notNull(),
  status: text("status").notNull().default("pending"),
  // pending | approved | rejected | invalidated | sent
  approvedHash: text("approved_hash"),
  decidedAt: time("decided_at"),
  createdAt: now("created_at"),
}, (t) => [
  index("review_items_run").on(t.runId, t.status),
  index("review_items_item").on(t.batchItemId),
]);

/** Local simulated mailbox. Always rendered as SIMULATION in the UI. */
export const mailboxMessages = sqliteTable("mailbox_messages", {
  id: id(),
  runId: text("run_id"),
  direction: text("direction").notNull().default("draft"), // draft | sent
  to: text("to").notNull(),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull().default(""),
  attachments: text("attachments", { mode: "json" }).$type<{ id: string; label: string; bytes?: number }[]>().notNull().$defaultFn(() => []),
  simulation: integer("simulation", { mode: "boolean" }).notNull().default(true),
  createdAt: now("created_at"),
  sentAt: time("sent_at"),
}, (t) => [
  index("mailbox_run").on(t.runId),
]);

/** Real email. Every row is approved on its exact content before it can be sent. */
export const outbox = sqliteTable("outbox", {
  id: id(),
  reviewId: text("review_id").unique(), // set when it came from the review inbox, so it is queued once
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  attachment: text("attachment"),
  status: text("status").notNull().default("draft"), // draft | approved | sending | sent | failed | uncertain
  contentHash: text("content_hash").notNull(),
  approvedHash: text("approved_hash"),
  error: text("error"),
  createdAt: now("created_at"),
  sentAt: time("sent_at"),
}, (t) => [
  index("outbox_status").on(t.status),
  index("outbox_hash").on(t.contentHash),
]);
