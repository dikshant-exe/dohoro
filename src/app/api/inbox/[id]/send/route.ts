import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { outbox } from "@/db/schema";
import { getReview, getRun, hashContent, markReview } from "@/lib/store";
import { settleRun } from "@/lib/runtime/settle";
import { attachmentHash, check, dropUnsent, messageHash, sendApproved } from "@/lib/email/outbox";
import { jsonError, messageOf } from "@/lib/api";

export const dynamic = "force-dynamic";

// Drafts being sent right now. A second press must not take the first one's queued copy away.
const sending = ((globalThis as typeof globalThis & { __dohoroInbox?: Set<string> }).__dohoroInbox ??= new Set<string>());

/** Send one approved draft from the review inbox as a real email, once. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (sending.has(id)) return jsonError("This email is being sent right now.", 409);
  sending.add(id);
  try {
    return await send(id);
  } finally {
    sending.delete(id);
  }
}

async function send(id: string) {
  const review = await getReview(id);
  if (!review || review.kind === "structured-change") return jsonError("Draft not found", 404);
  const p = review.payload as { subject?: string; body?: string; attachments?: { label: string }[] };
  const hash = hashContent({ to: review.recipient ?? null, subject: p.subject ?? null, body: p.body ?? null, attachments: p.attachments ?? null });
  if ((review.payload as { sentAt?: string }).sentAt) return jsonError("This email was already sent.", 409);
  if (review.status !== "approved" || review.approvedHash !== hash) return jsonError("Approve this draft first.", 409);
  if ((await getRun(review.runId))?.status === "cancelled") return jsonError("That run was cancelled, so nothing from it is sent.", 409);
  const attached = p.attachments?.[0]?.label;
  if (attached) {
    const approvedFile = (review.payload as { approvedFileHash?: string | null }).approvedFileHash;
    if (!approvedFile || approvedFile !== attachmentHash(attached)) {
      return jsonError("The attached file is not the one you approved (it changed, is missing, or the draft was approved before files were checked). Approve this draft again.", 409);
    }
  }
  if ((p.attachments?.length ?? 0) > 1) return jsonError("Only one attachment per email is supported.");

  try {
    const message = { to: review.recipient ?? "", subject: p.subject ?? "", body: p.body ?? "", attachment: p.attachments?.[0]?.label ?? null };
    check(message); // the same address, subject and body rules as the Email page
    const contentHash = messageHash(message); // the attachment must be a file you uploaded
    let [row] = await db.select().from(outbox).where(eq(outbox.reviewId, id)).limit(1);
    if (row && !["failed", "approved"].includes(row.status)) return jsonError(`This draft was already queued (${row.status}). See the Email page.`, 409);
    if (row) await db.delete(outbox).where(eq(outbox.id, row.id));
    [row] = await db.insert(outbox).values({ ...message, reviewId: id, contentHash, approvedHash: contentHash, status: "approved" }).returning();
    try {
      await sendApproved([row!.id]);
    } finally {
      // If it certainly did not go, it must not wait on the Email page to be sent later.
      const [left] = await db.select().from(outbox).where(eq(outbox.id, row!.id));
      if (left && (left.status === "approved" || left.status === "failed")) {
        await dropUnsent(id);
        row = { ...row!, error: left.error };
      }
    }
    const [after] = await db.select().from(outbox).where(eq(outbox.id, row!.id));
    if (after?.status !== "sent") return jsonError(after?.error ?? row!.error ?? "The email was not sent.", 502);
    await markReview(id, { sentAt: new Date().toISOString() });
    await settleRun(review.runId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(messageOf(err));
  }
}
