import { NextResponse } from "next/server";
import { listReviews, listRuns, getWorkflow } from "@/lib/store";
import { jsonError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  const reviews = await listReviews();
  const runs = await listRuns(100);
  const out = await Promise.all(
    reviews.map(async (r) => {
      const run = runs.find((x) => x.id === r.runId);
      const wf = run ? await getWorkflow(run.workflowId) : null;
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
        workflowName: wf?.name ?? "Unknown workflow",
        runStatus: run?.status ?? null,
      };
    }),
  );
  return NextResponse.json({ reviews: out, pending: out.filter((r) => r.runStatus !== "cancelled" && (r.status === "pending" || r.status === "invalidated")).length });
}

