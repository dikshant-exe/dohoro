import { NextResponse } from "next/server";
import { getReview, getRun, hashContent, markMessageSent, markReview } from "@/lib/store";
import { settleRun, wasDelivered } from "@/lib/runtime/settle";
import { jsonError, messageOf } from "@/lib/api";

export const dynamic = "force-dynamic";

/**
 * Deliver an approved draft — into the SIMULATED mailbox only.
 * Refuses if the approval no longer matches the current content.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const review = await getReview(id);
  if (!review) return jsonError("Review item not found", 404);

  if (wasDelivered(review)) return jsonError("This draft was already delivered or sent.", 409);
  if ((await getRun(review.runId))?.status === "cancelled") return jsonError("That run was cancelled, so nothing from it is delivered.", 409);

  const p = review.payload as { mailboxId?: string; to?: string; subject?: string; body?: string };
  const currentHash = hashContent({
    to: review.recipient ?? null,
    subject: p.subject ?? null,
    body: p.body ?? null,
    attachments: (review.payload.attachments as unknown[]) ?? null,
  });

  if (review.status !== "approved" || review.approvedHash !== currentHash) {
    return jsonError(
      "This draft is not approved for its current content. Review it again before delivery.",
      409,
      { status: review.status, approvalValid: false },
    );
  }

  try {
    if (p.mailboxId) await markMessageSent(p.mailboxId, { subject: p.subject, body: p.body });
    await markReview(id, { deliveredAt: new Date().toISOString() });
    await settleRun(review.runId);
    return NextResponse.json({ ok: true, simulation: true, deliveredTo: p.to });
  } catch (err) {
    return jsonError(messageOf(err), 500);
  }
}

