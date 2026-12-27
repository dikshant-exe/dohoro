import type { Page } from "playwright";
import { closeProfile, fence, isLocalOrigin, launchClean, openProfile } from "@/lib/browser";
import { dataDir } from "@/lib/paths";
import { friendlyError } from "@/lib/runtime/errors";
import { dropUnsent } from "@/lib/email/outbox";
import { approvalState, requestApproval } from "@/lib/runtime/approval";
import { db } from "@/db";
import { and, eq, isNotNull, or } from "drizzle-orm";
import { runSteps, runs as runsTable } from "@/db/schema";
import {
  allSteps,
  createReview, decideReview,
  createStepRows,
  findMatchingDraft,
  getRun,
  listReviews,
  getSpec,
  listBatchItems,
  getStep,
  itemSteps,
  nextBatchItem,
  reviewsFor,
  listSteps,
  patchBatchItem,
  patchRun,
  patchStep,
} from "@/lib/store";
import type { WorkflowSpec, WorkflowStep } from "@/lib/workflow/schema";
import { batchSummary, draftOutcome, REJECTED } from "@/lib/runtime/settle";
import { abandoned, describeTarget, executeStep, StepError, withSim, type StepErrorShape } from "@/lib/runtime/interpreter";

/**
 * Persisted execution state machine.
 *
 * - Every step transition is written before and after the browser action.
 * - Completed steps are never replayed on resume.
 * - Reads and local writes may retry within bounds; external writes are never
 *   silently retried — they reconcile against observed state or ask for review.
 */

export interface RunControl {
  pause: boolean;
  cancel: boolean;
  repair: boolean;
}

// Shared across route bundles, so every route sees the same live runs.
const globalRuns = globalThis as typeof globalThis & { __doneonceRuns?: Map<string, RunExecutor> };
const executors = (globalRuns.__doneonceRuns ??= new Map<string, RunExecutor>());
const runAgain = new Set<string>();

export function isRunActive(runId: string) {
  return executors.has(runId);
}

/** After a cancel, nothing that was waiting for a yes can still happen. */
async function withdrawApprovals(runId: string) {
  for (const i of await listBatchItems(runId)) if (i.status === "awaiting-review") await patchBatchItem(i.id, { status: "cancelled" });
  for (const s of await allSteps(runId)) if (s.status === "awaiting-review") await patchStep(s.id, { status: "cancelled" });
  for (const r of await listReviews(runId)) {
    await dropUnsent(r.id); // an email still queued from this run must not go later
    if (r.kind !== "structured-change" || r.status === "rejected") continue;
    await decideReview(r.id, "reject");
  }
}

/**
 * Nothing in a cancelled run is left waiting to happen. Called once the executor
 * has stopped, or when there was none: a row or step it was holding is closed too.
 */
async function closeCancelled(runId: string, spec?: WorkflowSpec) {
  for (const s of await allSteps(runId)) {
    if (s.status !== "pending" && s.status !== "running") continue;
    // A change cut off mid-way may have happened; "cancelled" would claim it did not.
    const unsure = s.status === "running" && spec?.steps.find((x) => x.id === s.stepId)?.sideEffect === "external-write";
    await patchStep(s.id, { status: unsure ? "uncertain" : "cancelled" });
  }
  for (const i of await listBatchItems(runId)) {
    if (["pending", "running", "interrupted"].includes(i.status)) await patchBatchItem(i.id, { status: "cancelled" });
  }
  await withdrawApprovals(runId);
}

const FINISHED = ["completed", "cancelled", "failed", "rejected", "preflight-blocked"];

/** A request that does not fit the run's state. Routes answer it with 409. */
export class RunStateError extends Error {}

export async function controlRun(runId: string, action: "pause" | "resume" | "cancel"): Promise<void> {
  // A finished run stays finished: pausing or cancelling it must not rewrite what happened.
  const current = (await getRun(runId))?.status;
  if (action === "cancel" && current === "cancelled") return;
  if (action === "cancel" && current && FINISHED.includes(current)) throw new RunStateError(`This run is already ${current}, so there is nothing to cancel.`);
  if (action === "pause" && current && !["queued", "running", "paused", "interrupted"].includes(current)) {
    throw new RunStateError(`A run that is ${current} cannot be paused.`);
  }
  const ex = executors.get(runId);
  if (ex) {
    if (action === "pause") {
      ex.flags.pause = true;
      resumed.delete(runId);
    }
    if (action === "cancel") {
      ex.flags.cancel = true;
      ex.abortSoon();
      await patchRun(runId, { status: "cancelled", finishedAt: new Date() });
      // Rows not started yet are settled now; the one in hand when the executor stops.
      for (const i of await listBatchItems(runId)) if (i.status === "pending") await patchBatchItem(i.id, { status: "cancelled" });
      await withdrawApprovals(runId);
    }
    if (action === "resume") {
      ex.flags.pause = false;
      // If it is already too far into stopping to notice, startRun starts it again.
      resumed.add(runId);
    }
    return;
  }
  const run = await getRun(runId);
  if (!run) throw new Error("Run not found");
  if (action === "pause") await patchRun(runId, { status: "paused" });
  if (action === "cancel") {
    await patchRun(runId, { status: "cancelled", finishedAt: new Date() });
    await closeCancelled(runId, await getSpec(run.workflowId, run.workflowVersion) ?? undefined);
  }
}

/** Any run being carried out right now. */
export const anyRunActive = () => executors.size > 0;

/** Rows and steps marked "running" with nothing running them: the work was cut off. */
async function settleCutOff(runId: string, spec?: WorkflowSpec) {
  for (const s of await allSteps(runId)) {
    if (s.status !== "running") continue;
    const uncertain = spec?.steps.find((x) => x.id === s.stepId)?.sideEffect === "external-write";
    await patchStep(s.id, {
      status: uncertain ? "uncertain" : "pending",
      error: uncertain
        ? {
            code: "interrupted-uncertain",
            message: "The process stopped after this action was dispatched but before its result was confirmed.",
            hint: "Resume the run: Dohoro checks the mailbox before doing anything again.",
          }
        : null,
    });
  }
  for (const i of await listBatchItems(runId)) if (i.status === "running") await patchBatchItem(i.id, { status: "interrupted" });
}

/** Called on app load: a run left "running" with no live executor was interrupted. */
export async function reconcileInterruptedRuns(): Promise<string[]> {
  // "queued" after it had started: an answer given while it ran was saved just before Dohoro stopped.
  const running = await db
    .select()
    .from(runsTable)
    .where(or(eq(runsTable.status, "running"), and(eq(runsTable.status, "queued"), isNotNull(runsTable.startedAt))));
  const fixed: string[] = [];
  for (const run of running) {
    if (executors.has(run.id)) continue;
    await settleCutOff(run.id, (await getSpec(run.workflowId, run.workflowVersion)) ?? undefined);
    await patchRun(run.id, { status: "interrupted" });
    fixed.push(run.id);
  }
  return fixed;
}

/** Rows before the clean automation browser is replaced, to give its memory back. */
const ROWS_PER_BROWSER = 50;

/** Runs whose pause was called off while the executor was still there. */
const resumed = new Set<string>();

export async function startRun(runId: string): Promise<void> {
  if (executors.has(runId)) {
    // Still winding down from the last pause: run once more after it, don't drop the request.
    runAgain.add(runId);
    return;
  }
  for (;;) {
    runAgain.delete(runId);
    resumed.delete(runId);
    const ex = new RunExecutor(runId);
    executors.set(runId, ex);
    try {
      await ex.start();
    } finally {
      executors.delete(runId);
    }
    const again = runAgain.delete(runId);
    const wanted = resumed.delete(runId);
    if (!again && !wanted) return;
    const status = (await getRun(runId))?.status;
    // A resume only matters if the run did end up paused.
    if (status === "cancelled" || (!again && status !== "paused")) return;
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

class RunExecutor {
  flags: RunControl = { pause: false, cancel: false, repair: false };
  private close?: () => Promise<void>;
  constructor(private runId: string) {}

  /** The sample portal runs hidden in a clean browser; real sites use your saved profile. */
  private async launch(spec: WorkflowSpec): Promise<{ page: Page; dir: string; close: () => Promise<void>; disposable?: boolean }> {
    const dir = dataDir("runs", this.runId);
    if (spec.allowedOrigins.every(isLocalOrigin)) {
      const browser = await launchClean(spec.allowedOrigins);
      const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, serviceWorkers: "block" });
      await fence(context, spec.allowedOrigins);
      return { page: await context.newPage(), dir, close: () => browser.close().catch(() => {}), disposable: true };
    }
    const owner = `run ${this.runId.slice(0, 8)}`;
    const context = await openProfile(owner, spec.allowedOrigins);
    return { page: context.pages()[0] ?? (await context.newPage()), dir, close: () => closeProfile(owner) };
  }

  /** Cancel must work even when the page has stopped answering. */
  abortSoon() {
    setTimeout(() => void this.close?.(), 3000).unref();
  }

  async start() {
    const run = await getRun(this.runId);
    if (!run) return;
    if (["completed", "cancelled", "failed", "rejected"].includes(run.status)) return;
    const spec = await getSpec(run.workflowId, run.workflowVersion);
    if (!spec) {
      await patchRun(this.runId, {
        status: "failed",
        error: { code: "spec-missing", message: "The workflow version used by this run no longer exists." },
        finishedAt: new Date(),
      });
      return;
    }

    if (!spec.provenance.reviewedAt) {
      await patchRun(this.runId, {
        status: "paused",
        error: { code: "review-required", message: "Review this workflow's inferred mappings before running it.", hint: "Open the workflow, confirm the mappings, then resume this run." },
      });
      return;
    }

    const simulate = typeof (run.input as Record<string, unknown>).__simulate === "string" ? String((run.input as Record<string, unknown>).__simulate) : undefined;
    // Left over from an earlier attempt that broke off: only one executor works on a run at a time.
    await settleCutOff(this.runId, spec);
    await patchRun(this.runId, { status: "running", startedAt: run.startedAt ?? new Date(), error: null });
    let session: Awaited<ReturnType<RunExecutor["launch"]>>;
    try {
      session = await this.launch(spec);
    } catch (err) {
      await patchRun(this.runId, { status: "paused", error: { code: "browser-unavailable", message: err instanceof Error ? err.message : String(err), hint: "Then resume this run." } });
      return;
    }
    let { page } = session;
    const { dir } = session;
    this.close = session.close;

    try {
      if (run.mode === "single") {
        const rows = await listSteps(this.runId);
        await this.executeSequence(spec, rows, (run.input as Record<string, unknown>) ?? {}, null, page, dir, simulate);
        await this.finalizeSingle(spec);
      } else {
        // Re-read each time: an approval given mid-run puts its row back in the queue.
        const tried = new Set<string>();
        for (;;) {
          if (this.flags.cancel || this.flags.pause) break;
          const item = await nextBatchItem(this.runId, tried);
          if (!item) break;
          // A browser that has run many rows holds on to their memory. The clean one holds nothing
          // you need between rows, so start a new one. (Your saved sign-ins use a different one.)
          // A page given up on (it stopped answering) is closed; the next row needs a new one.
          if (abandoned.has(page) || (session.disposable && tried.size && tried.size % ROWS_PER_BROWSER === 0)) {
            await session.close();
            session = await this.launch(spec);
            page = session.page;
            this.close = session.close;
          }
          tried.add(item.id);
          await patchBatchItem(item.id, { status: "running" });
          if (!(await itemSteps(item.id)).length) await createStepRows(this.runId, spec, item.id);
          const freshRows = await itemSteps(item.id);
          await this.executeSequence(spec, freshRows, item.input as Record<string, string>, item.id, page, dir, simulate);
          await this.finalizeItem(spec, item.id);
          if (this.flags.repair) break;
        }
        await this.finalizeBatch();
      }
    } catch (err) {
      // Cancelling closes the browser under the step; that is not a crash.
      if (!this.flags.cancel) await patchRun(this.runId, {
        status: "failed",
        error: {
          code: "runner-crash",
          message: `The run stopped: ${friendlyError(err)}`,
          hint: "Run history is preserved. Resume the run to continue from the last completed step.",
        },
        finishedAt: new Date(),
      });
    } finally {
      if (this.flags.cancel) {
        await patchRun(this.runId, { status: "cancelled", finishedAt: new Date() });
        await closeCancelled(this.runId, spec);
      }
      await session.close();
    }
  }

  private async executeSequence(
    spec: WorkflowSpec,
    rows: (typeof runSteps.$inferSelect)[],
    inputs: Record<string, unknown>,
    batchItemId: string | null,
    page: Page,
    dir: string,
    simulate?: string,
  ) {
    // A resumed run starts in a blank browser. Rebuild the page by replaying
    // completed read-only steps. Writes are never replayed.
    if (rows.some((r) => r.status === "completed") && rows.some((r) => ["pending", "failed", "awaiting-review"].includes(r.status))) {
      for (const row of rows) {
        if (row.status !== "completed") continue;
        const step = spec.steps.find((s) => s.id === row.stepId);
        if (!step || step.sideEffect !== "read") continue;
        try {
          await executeStep(step, { page, spec, inputs, runDir: dir, simulate });
        } catch (err) {
          const shape = err instanceof StepError ? err.toShape() : { code: "runtime-error", message: friendlyError(err) };
          const next = rows.find((r) => r.status === "pending" || r.status === "failed")!;
          await patchStep(next.id, { status: "failed", error: { ...shape, message: `Could not restore the page before resuming: ${shape.message}` } });
          return;
        }
      }
    }

    for (const row of rows) {
      if (this.flags.cancel) {
        if (row.status === "pending") await patchStep(row.id, { status: "cancelled" });
        continue;
      }
      if (this.flags.pause) return;
      if (row.status === "completed" || row.status === "skipped" || row.status === "cancelled") continue;

      // Only a person can settle an uncertain change on a real site.
      if (row.status === "uncertain" && row.actionKind !== "draft") return;

      // An uncertain draft is settled by looking, not by doing it again.
      if (row.status === "uncertain") {
        const reviewed = (await reviewsFor(this.runId, batchItemId)).length > 0;
        if (reviewed) continue;
        const existing = await findMatchingDraft(String(inputs.recipient ?? ""), String(inputs.subject ?? ""), String(inputs.message ?? ""), row.startedAt ?? undefined);
        if (existing) {
          await createReview({
            runId: this.runId,
            batchItemId: batchItemId ?? undefined,
            kind: "message-draft",
            title: `Uncertain draft → ${existing.to}`,
            recipient: existing.to,
            payload: { to: existing.to, subject: existing.subject, body: existing.body, attachments: existing.attachments, mailboxId: existing.id, uncertain: true },
          });
          continue;
        }
      }

      const step = spec.steps.find((s) => s.id === row.stepId);
      if (!step || step.excluded) {
        await patchStep(row.id, { status: "skipped", finishedAt: new Date() });
        continue;
      }

      if (step.approval) {
        let target: string;
        try {
          target = await describeTarget(page, step, inputs);
        } catch (err) {
          const shape: StepErrorShape = err instanceof StepError ? err.toShape() : { code: "runtime-error", message: friendlyError(err) };
          await patchStep(row.id, { status: "failed", error: shape, evidence: shape.evidence ?? null, finishedAt: new Date() });
          if (notActed(shape.code) && step.recovery === "pause-for-repair") {
            this.flags.pause = true;
            this.flags.repair = true;
          }
          return;
        }
        const approval = await approvalState(this.runId, batchItemId, step, spec, inputs, page.url(), target);
        if (approval === "rejected") {
          await patchStep(row.id, { status: "cancelled", finishedAt: new Date() });
          return;
        }
        if (approval !== "approved") {
          if (approval === "none") await requestApproval(this.runId, batchItemId, step, spec, inputs, page.url(), target);
          await patchStep(row.id, { status: "awaiting-review" });
          return;
        }
      }

      const maxAttempts = 1 + (step.retries.classify === "external-write" ? 0 : step.retries.max);
      let attempts = row.attempts + 1;
      // A step that never reached the site, or only reads it, may start counting again.
      if (step.sideEffect === "read" || (row.status === "failed" && notActed(row.error?.code))) {
        if (attempts > maxAttempts) attempts = 1;
      } else if (attempts > maxAttempts) {
        await patchStep(row.id, {
          status: "uncertain",
          error: { code: "effect-uncertain", message: "This may already have been done.", hint: "Check the site yourself. Dohoro will not try this again." },
          finishedAt: new Date(),
        });
        return;
      }
      const startedAt = new Date();
      await patchStep(row.id, { status: "running", attempts, startedAt, error: null });

      let lastError: StepErrorShape | null = null;
      let done = false;

      while (attempts <= maxAttempts && !done) {
        try {
          const out = await executeStep(step, { page, spec, inputs, runDir: dir, simulate });
          if (step.kind === "draft") {
            const draft = await this.captureDraft(page, inputs, spec, startedAt);
            await patchStep(row.id, {
              status: "completed",
              output: { ...out.output, ...draft.output },
              evidence: out.evidence as Record<string, unknown>,
              finishedAt: new Date(),
            });
            if (batchItemId) {
              await patchBatchItem(batchItemId, { output: draft.output as Record<string, unknown> });
            }
            if (draft.review) {
              await createReview({
                runId: this.runId,
                batchItemId: batchItemId ?? undefined,
                kind: "message-draft",
                title: `Invoice email → ${draft.output.to}`,
                recipient: String(draft.output.to ?? ""),
                payload: draft.review,
              });
            }
            done = true;
            break;
          }
          await patchStep(row.id, {
            status: "completed",
            output: out.output,
            evidence: out.evidence as Record<string, unknown>,
            finishedAt: new Date(),
          });
          done = true;
        } catch (err) {
          const shape: StepErrorShape =
            err instanceof StepError
              ? err.toShape()
              : { code: "runtime-error", message: friendlyError(err) };

          if (step.sideEffect === "external-write") {
            await this.handleExternalFailure(step, shape, row.id, batchItemId, inputs, page, startedAt);
            // Uncertain writes may continue to the review step; failures stop here.
            if ((await getStep(row.id))?.status !== "uncertain") return;
            done = true;
            break;
          }

          lastError = shape;
          const canRetry = step.retries.classify === "read" && attempts < maxAttempts;
          if (canRetry) {
            await sleep(step.retries.backoffMs);
            attempts++;
            await patchStep(row.id, { attempts });
            continue;
          }

          const needsRepair = notActed(shape.code) && step.recovery === "pause-for-repair";
          await patchStep(row.id, {
            status: "failed",
            error: shape,
            evidence: (shape.evidence as Record<string, unknown>) ?? null,
            finishedAt: new Date(),
          });
          if (needsRepair) {
            this.flags.pause = true;
            this.flags.repair = true;
            return;
          }
          return; // later steps depend on this one: never carry on past a failure
        }
      }
      if (!done && lastError) {
        await patchStep(row.id, { status: "failed", error: lastError, finishedAt: new Date() });
        return;
      }
    }
  }

  /**
   * External writes are never retried blindly. We reconcile against observed
   * state (the simulated mailbox) and, if the effect may already exist, mark
   * the step uncertain and route it to review.
   */
  private async handleExternalFailure(
    step: WorkflowStep,
    shape: StepErrorShape,
    stepRowId: string,
    batchItemId: string | null,
    inputs: Record<string, unknown>,
    page: Page,
    since: Date,
  ) {
    if (step.kind !== "draft") {
      const notStarted = notActed(shape.code);
      await patchStep(stepRowId, {
        status: notStarted ? "failed" : "uncertain",
        error: notStarted ? shape : { ...shape, code: "effect-uncertain", hint: "Check the site yourself. Dohoro will not try this again." },
        finishedAt: new Date(),
      });
      if (notStarted && step.recovery === "pause-for-repair") {
        this.flags.pause = true;
        this.flags.repair = true;
      }
      return;
    }
    const form = await readForm(page).catch(() => null);
    const to = String(form?.to ?? inputs.recipient ?? "");
    const subject = String(form?.subject ?? inputs.subject ?? "");
    const body = String(form?.body ?? inputs.message ?? "");
    let existing = to && subject ? await findMatchingDraft(to, subject, body, since).catch(() => null) : null;
    // A slow save may land after the page gave up waiting. Looking once, too early, would
    // wrongly say it is safe to retry. If the action ran at all, give it time to show up.
    const actionRan = !["locator-not-found", "ambiguous-target", "human-check"].includes(shape.code);
    for (let i = 0; actionRan && !existing && to && subject && i < 16; i++) {
      await sleep(500);
      existing = await findMatchingDraft(to, subject, body, since).catch(() => null);
    }

    if (existing) {
      await patchStep(stepRowId, {
        status: "uncertain",
        error: {
          code: "effect-uncertain",
          message: `The action may already have taken effect: a matching draft exists in the simulated mailbox, but the page did not confirm it.`,
          hint: "Nothing is retried automatically. Review the existing draft — approve it to keep it, or reject it to discard it.",
          evidence: { mailboxId: existing.id, form },
        },
        output: { mailboxId: existing.id, to, subject, body },
        finishedAt: new Date(),
      });
      await createReview({
        runId: this.runId,
        batchItemId: batchItemId ?? undefined,
        kind: "message-draft",
        title: `Uncertain draft → ${to}`,
        recipient: to,
        payload: { subject, body, attachments: [], mailboxId: existing.id, uncertain: true },
      });
      if (batchItemId) await patchBatchItem(batchItemId, { status: "awaiting-review" });
      return;
    }

    await patchStep(stepRowId, {
      status: "failed",
      error: {
        ...shape,
        hint:
          shape.hint ??
          "No matching effect was found, so a retry is safe once the underlying problem is fixed.",
      },
      finishedAt: new Date(),
    });
    if (notActed(shape.code) && step.recovery === "pause-for-repair") {
      this.flags.pause = true;
      this.flags.repair = true;
    }
  }

  /** Read the real form state the portal is holding, then locate the draft it created. */
  private async captureDraft(page: Page, inputs: Record<string, unknown>, spec: WorkflowSpec, since: Date) {
    const form = await readForm(page);
    const attachment = form.attachment;
    const draft = await findMatchingDraft(form.to, form.subject, form.body, since);
    if (!draft) {
      throw new StepError({
        code: "draft-not-persisted",
        message: "The page reported success but no matching draft exists in the simulated mailbox.",
        hint: "This is a real inconsistency, not a silent failure. The item stays failed so you can investigate.",
        evidence: { form },
      });
    }
    const attachments = draft.attachments?.length
      ? draft.attachments
      : attachment
        ? [{ id: attachment.replace(/\.pdf$/i, ""), label: attachment }]
        : [];
    return {
      output: {
        mailboxId: draft.id,
        to: form.to,
        subject: form.subject,
        body: form.body,
        attachments: attachments.map((a) => a.label ?? a.id),
        simulation: true,
        workflowId: spec.id,
        inputRecipient: inputs.recipient ?? null,
      },
      review: {
        mailboxId: draft.id,
        to: form.to,
        subject: form.subject,
        body: form.body,
        attachments,
        simulation: true,
      },
    };
  }

  private async finalizeItem(spec: WorkflowSpec, itemId: string) {
    const rows = await itemSteps(itemId);
    const failed = rows.find((r) => r.status === "failed");
    const uncertain = rows.find((r) => r.status === "uncertain");
    const pending = rows.find((r) => r.status === "pending" || r.status === "running");
    const itemReviews = await reviewsFor(this.runId, itemId);

    if (this.flags.cancel) return;
    // A change that may have happened is for you to check; it is never picked up again.
    const unsure = rows.find((r) => r.status === "uncertain" && r.actionKind !== "draft");
    if (unsure) {
      await patchBatchItem(itemId, { status: "failed", error: unsure.error, finishedAt: new Date() });
      return;
    }
    if (failed) {
      await patchBatchItem(itemId, { status: "failed", error: failed.error, finishedAt: new Date() });
      return;
    }
    if (rows.some((r) => r.status === "awaiting-review")) {
      await patchBatchItem(itemId, { status: "awaiting-review" });
      return;
    }
    if (rows.some((r) => r.status === "cancelled")) {
      await patchBatchItem(itemId, { status: "cancelled", finishedAt: new Date() });
      return;
    }
    if (pending && !failed) {
      await patchBatchItem(itemId, { status: "interrupted" });
      return;
    }
    const outcome = draftOutcome(itemReviews);
    if (outcome === "waiting" || (uncertain && !outcome)) {
      await patchBatchItem(itemId, { status: "awaiting-review", finishedAt: new Date() });
      return;
    }
    if (outcome === "rejected") {
      await patchBatchItem(itemId, { status: "rejected", error: REJECTED, finishedAt: new Date() });
      return;
    }
    await patchBatchItem(itemId, { status: "completed", finishedAt: new Date() });
  }

  private async finalizeSingle(spec: WorkflowSpec) {
    const rows = await listSteps(this.runId);
    const failed = rows.find((r) => r.status === "failed");
    const pending = rows.find((r) => r.status === "pending" || r.status === "running");
    if (this.flags.cancel) {
      await patchRun(this.runId, { status: "cancelled", finishedAt: new Date() });
      return;
    }
    const unsure = rows.find((r) => r.status === "uncertain" && r.actionKind !== "draft");
    if (unsure) {
      await patchRun(this.runId, { status: "needs-attention", error: unsure.error, finishedAt: new Date() });
      return;
    }
    if (this.flags.repair || (failed && notActed(failed.error?.code))) {
      await patchRun(this.runId, {
        status: "paused",
        error: failed?.error ?? null,
      });
      return;
    }
    if (rows.some((r) => r.status === "awaiting-review" || r.status === "uncertain") && !failed) {
      await patchRun(this.runId, { status: "awaiting-review" });
      return;
    }
    if (rows.some((r) => r.status === "cancelled")) {
      await patchRun(this.runId, { status: "cancelled", finishedAt: new Date() });
      return;
    }
    if (pending && !failed) {
      await patchRun(this.runId, { status: "paused" });
      return;
    }
    if (failed) {
      await patchRun(this.runId, { status: "failed", error: failed.error, finishedAt: new Date() });
      return;
    }
    const outcome = draftOutcome(await listReviews(this.runId));
    if (spec.review.required && outcome === "waiting") {
      await patchRun(this.runId, { status: "awaiting-review", finishedAt: new Date() });
      return;
    }
    if (outcome === "rejected") {
      await patchRun(this.runId, { status: "rejected", error: REJECTED, finishedAt: new Date() });
      return;
    }
    await patchRun(this.runId, { status: "completed", finishedAt: new Date(), error: null });
  }

  private async finalizeBatch() {
    const run = await getRun(this.runId);
    if (!run) return;
    const items = await listBatchItems(this.runId);
    if (this.flags.cancel) {
      await patchRun(this.runId, { status: "cancelled", finishedAt: new Date() });
      return;
    }
    if (this.flags.repair) {
      const broken = items.find((i) => i.status === "failed" || i.status === "running");
      const steps = await allSteps(this.runId);
      const repairStep = steps.find((s) => s.status === "failed");
      await patchRun(this.runId, { status: "paused", error: repairStep?.error ?? broken?.error ?? null });
      return;
    }
    if (this.flags.pause || items.some((i) => i.status === "running" || i.status === "interrupted")) {
      await patchRun(this.runId, { status: "paused" });
      return;
    }
    if (items.some((i) => i.status === "pending")) {
      await patchRun(this.runId, { status: "paused" });
      return;
    }
    await patchRun(this.runId, { ...batchSummary(items), finishedAt: new Date() });
  }
}

async function readForm(page: Page): Promise<{ to: string; subject: string; body: string; attachment: string }> {
  const grab = async (sel: string) => page.locator(sel).first().inputValue().catch(() => "");
  return {
    to: await grab('[name="to"]'),
    subject: await grab('[name="subject"]'),
    body: await grab('[name="message"]'),
    attachment: await grab('[name="attachment"]'),
  };
}

/** Resume a paused/interrupted run from its last persisted checkpoint. */
/** Errors that mean the step never did anything on the page, so it is safe to try again after a fix or a person's help. */
const notActed = (code?: string) => code === "locator-not-found" || code === "human-check";

export async function resumeRun(runId: string) {
  await patchRun(runId, { status: "queued", error: null });
  await startRun(runId);
}

async function resetItem(runId: string, itemId: string) {
  const rows = await itemSteps(itemId);
  for (const r of rows) {
    if (r.status === "failed" || r.status === "cancelled") { // never redo an "uncertain" write
      await patchStep(r.id, { status: "pending", error: null, attempts: 0, finishedAt: null });
    }
  }
  await patchBatchItem(itemId, { status: "pending", error: null, finishedAt: null });
}

async function queueAndStart(runId: string) {
  const run = await getRun(runId);
  if (run && run.status !== "running") await patchRun(runId, { status: "queued", error: null });
  await startRun(runId);
}

export async function retryItem(runId: string, itemId: string) {
  await resetItem(runId, itemId);
  await queueAndStart(runId);
}

/** Rerun several rows in one go: all are reset first, then the run starts once. */
export async function retryItems(runId: string, itemIds: string[]) {
  for (const id of itemIds) await resetItem(runId, id);
  await queueAndStart(runId);
}

export { executors as runExecutors };
