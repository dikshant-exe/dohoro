import { NextResponse } from "next/server";
import { listReviews, listWorkflows, pendingReviewCount, runSummaries } from "@/lib/store";
import { jsonError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  // The sidebar asks every few seconds and needs only the number.
  if (new URL(req.url).searchParams.has("count")) return NextResponse.json({ pending: await pendingReviewCount() });
  const reviews = await listReviews();
  const runs = new Map((await runSummaries()).map((r) => [r.id, r]));
  const names = new Map((await listWorkflows()).map((w) => [w.id, w.name]));
  const out = reviews.map((r) => {
      const run = runs.get(r.runId);
      return {
        id: r.id,
        runId: r.runId,
        batchItemId: r.batchItemId,
        kind: r.kind,
        title: r.title,
        recipient: r.recipient,
        payload: r.payload,
        contentHash: r.contentHash,
        status: r.status,
        approvedHash: r.approvedHash,
        createdAt: r.createdAt,
        decidedAt: r.decidedAt,
        workflowName: (run && names.get(run.workflowId)) ?? "Unknown workflow",
        runStatus: run?.status ?? null,
      };
  });
  return NextResponse.json({ reviews: out, pending: out.filter((r) => r.runStatus !== "cancelled" && (r.status === "pending" || r.status === "invalidated")).length });
}

