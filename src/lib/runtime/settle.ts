/**
 * What a row, and then its run, amount to after you have decided on its drafts.
 * A draft is finished only once it was delivered or sent, or you rejected it;
 * "approved" still has something left to do.
 */
import { getRun, listBatchItems, listReviews, patchBatchItem, patchRun } from "@/lib/store";

interface ReviewLike {
  kind: string;
  status: string;
  payload: Record<string, unknown>;
}

export const wasDelivered = (r: ReviewLike) => Boolean(r.payload.deliveredAt || r.payload.sentAt);

/** null when there are no drafts to decide on. */
export function draftOutcome(reviews: ReviewLike[]): "waiting" | "done" | "rejected" | null {
  // An action that waits for a yes ("structured-change") is carried out by the run itself.
  const drafts = reviews.filter((r) => r.kind !== "structured-change");
  if (!drafts.length) return null;
  if (drafts.some((r) => r.status !== "rejected" && !wasDelivered(r))) return "waiting";
  return drafts.every((r) => r.status === "rejected") ? "rejected" : "done";
}

export const REJECTED = { code: "rejected", message: "You rejected this draft. Nothing was sent." };

export function batchSummary(items: { status: string }[]) {
  const count = (status: string) => items.filter((i) => i.status === status).length;
  const [failed, blocked, completed, rejected] = [count("failed"), count("blocked"), count("completed"), count("rejected")];
  if (count("awaiting-review")) return { status: "awaiting-review", error: null };
  if (failed + blocked > 0) {
    return {
      status: "needs-attention",
      error: {
        code: "partial-failure",
        message: `${failed} item(s) failed and ${blocked} were blocked by preflight. ${completed} completed${rejected ? `, ${rejected} rejected by you` : ""}.`,
        hint: "Open the run to see each item's explanation, fix the source data, and rerun only the eligible items.",
      },
    };
  }
  if (rejected && !completed) return { status: "rejected", error: { code: "rejected", message: "You rejected every draft, so nothing was sent." } };
  return { status: "completed", error: rejected ? { code: "some-rejected", message: `${completed} completed. ${rejected} rejected by you and not sent.` } : null };
}

/** Bring row and run statuses in line after a decision, a delivery or a send. */
export async function settleRun(runId: string): Promise<void> {
  const run = await getRun(runId);
  // Only a run that has stopped executing is settled here; the runner settles a live one.
  if (!run || !["awaiting-review", "completed", "needs-attention", "rejected"].includes(run.status)) return;
  const reviews = await listReviews(runId);

  if (run.mode !== "batch") {
    const outcome = draftOutcome(reviews);
    if (!outcome) return;
    if (outcome === "waiting") await patchRun(runId, { status: "awaiting-review", error: null });
    else if (outcome === "rejected") await patchRun(runId, { status: "rejected", error: REJECTED, finishedAt: new Date() });
    else await patchRun(runId, { status: "completed", error: null, finishedAt: new Date() });
    return;
  }

  for (const item of await listBatchItems(runId)) {
    if (!["awaiting-review", "completed", "rejected"].includes(item.status)) continue;
    const outcome = draftOutcome(reviews.filter((r) => r.batchItemId === item.id));
    if (!outcome) continue;
    const status = outcome === "waiting" ? "awaiting-review" : outcome === "rejected" ? "rejected" : "completed";
    if (status !== item.status) {
      await patchBatchItem(item.id, { status, error: status === "rejected" ? REJECTED : null, finishedAt: new Date() });
    }
  }
  const items = await listBatchItems(runId);
  if (items.some((i) => i.status === "pending" || i.status === "running" || i.status === "interrupted")) return;
  await patchRun(runId, { ...batchSummary(items), finishedAt: new Date() });
}
