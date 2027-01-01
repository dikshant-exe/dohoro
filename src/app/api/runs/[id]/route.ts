import { NextResponse } from "next/server";
import { deleteRun, allSteps, stepsToShow, getRun, getSpec, getWorkflow, listBatchItems, listReviews } from "@/lib/store";
import { isRunActive } from "@/lib/runtime/runner";
import { jsonError } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Above this many rows the page is sent only what it can show, not every step of every row. */
const LARGE = 200;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const run = await getRun(id);
  if (!run) return jsonError("Run not found", 404);
  const spec = await getSpec(run.workflowId, run.workflowVersion);
  const wf = await getWorkflow(run.workflowId);
  const items = run.mode === "batch" ? await listBatchItems(id) : [];
  let steps = await (items.length > LARGE ? stepsToShow(id, new URL(req.url).searchParams.get("item") ?? items[0]!.id) : allSteps(id));
  let reviews = await listReviews(id);
  const reviewCount = reviews.length;
  if (items.length > LARGE) reviews = reviews.slice(0, 50);

  const active = isRunActive(id);
  const interrupted = run.status === "running" && !active;

  return NextResponse.json({
    run,
    workflow: wf ? { id: wf.id, name: wf.name, currentVersion: wf.currentVersion } : null,
    spec,
    steps,
    items,
    reviews,
    reviewCount,
    execution: { active, interrupted, mode: run.mode },
  });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await getRun(id))) return jsonError("Run not found", 404);
  if (isRunActive(id)) return jsonError("This run is still going. Cancel it first.", 409);
  await deleteRun(id);
  return NextResponse.json({ ok: true });
}
