import { NextResponse } from "next/server";
import { attachmentHash, dropUnsent } from "@/lib/email/outbox";
import { decideReview, recordApprovedFile, getRun, getReview, listReviews, patchBatchItem, patchRun, stepCarriedOut } from "@/lib/store";
import { isRunActive, startRun } from "@/lib/runtime/runner";
import { settleRun } from "@/lib/runtime/settle";
import { sendingDrafts } from "@/lib/email/in-flight";
import { jsonError, messageOf, readJson } from "@/lib/api";

export const dynamic = "force-dynamic";

/**
 * Approve / reject / edit. Approval binds to contentHash; editing recomputes
 * it, which invalidates any earlier approval.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { action?: "approve" | "reject" | "edit"; payload?: Record<string, unknown> };
  try {
    body = await readJson(req);
  } catch {
    return jsonError("Invalid JSON body");
  }
  if (!["approve", "reject", "edit"].includes(body.action ?? "")) {
    return jsonError("action must be approve, reject or edit");
  }
  try {
    if (body.action === "edit" && !body.payload) return jsonError("payload is required when editing");
    const action = body.action as "approve" | "reject" | "edit";
    if (action === "edit" && (await getReview(id))?.kind === "structured-change") {
      return jsonError("This action cannot be edited. Reject it and run again with the right values.");
    }
    const before = await getReview(id);
    if (before && (await getRun(before.runId))?.status === "cancelled") {
      return jsonError("That run was cancelled, so there is nothing to decide.", 409);
    }
    if (sendingDrafts.has(id)) return jsonError("This email is being sent right now, so it can no longer change.", 409);
    const stepId = before?.kind === "structured-change" ? before.payload.stepId : undefined;
    if (before && typeof stepId === "string" && (await stepCarriedOut(before.runId, before.batchItemId, stepId))) {
      return jsonError("This action has already been carried out, or is being, so your answer can no longer change.", 409);
    }
    const updated = await decideReview(id, action, body.payload);
    // Approving a draft with a file approves that exact file, not whatever has that name later.
    if (action === "approve" && updated.kind !== "structured-change") {
      const label = (updated.payload as { attachments?: { label?: string }[] }).attachments?.[0]?.label;
      if (label) await recordApprovedFile(id, attachmentHash(label));
    }
    // 3. A changed or rejected draft must not stay queued as an email.
    if (action !== "approve") await dropUnsent(id);

    // Any pending review for the same batch item becomes invalidated when the
    // content changes, because approval was bound to the previous content.
    if (body.action === "edit") {
      const siblings = await listReviews(updated.runId);
      for (const s of siblings) {
        if (s.id !== updated.id && s.batchItemId === updated.batchItemId && s.status === "approved" && s.approvedHash !== s.contentHash) {
          await decideReview(s.id, "edit", s.payload as Record<string, unknown>);
        }
      }
    }
    await settleRun(updated.runId);
    // Your answer releases (or cancels) the action that was waiting for it.
    if (updated.kind === "structured-change" && action !== "edit") {
      if (updated.batchItemId) await patchBatchItem(updated.batchItemId, { status: "pending", finishedAt: null });
      // Answering one row does not call off a pause, or restart a run that was cut off: Resume does.
      const status = (await getRun(updated.runId))?.status;
      if (status !== "paused" && status !== "interrupted") {
        // A live run picks the row up itself; rewriting its status here would hide that it is running.
        if (!isRunActive(updated.runId)) await patchRun(updated.runId, { status: "queued", error: null });
        void startRun(updated.runId);
      }
    }
    return NextResponse.json({ review: updated });
  } catch (err) {
    return jsonError(messageOf(err), 400);
  }
}

