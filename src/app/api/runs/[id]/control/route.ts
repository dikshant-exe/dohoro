import { NextResponse } from "next/server";
import { controlRun, isRunActive, RunStateError, startRun } from "@/lib/runtime/runner";
import { getRun, patchRun } from "@/lib/store";
import { jsonError, messageOf, readJson } from "@/lib/api";

export const dynamic = "force-dynamic";

/** pause | resume | cancel — honoured at step boundaries (safe checkpoints). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const run = await getRun(id);
  if (!run) return jsonError("Run not found", 404);

  let body: { action?: string };
  try {
    body = await readJson(req);
  } catch {
    return jsonError("Invalid JSON body");
  }
  const action = body.action;
  if (!["pause", "resume", "cancel"].includes(action ?? "")) return jsonError("action must be pause, resume or cancel");

  try {
    if (action === "resume") {
      if (["completed", "cancelled", "rejected", "preflight-blocked"].includes(run.status)) {
        return jsonError(`A ${run.status} run cannot be resumed. Start a new run instead.`, 409);
      }
      if (isRunActive(id)) {
        // It may still be stopping after a pause; the runner calls the pause off.
        await controlRun(id, "resume");
        return NextResponse.json({ status: run.status, active: true, resuming: true });
      }
      await patchRun(id, { status: "queued", error: null });
      void startRun(id);
      return NextResponse.json({ status: "queued", active: false, resuming: true });
    }
    await controlRun(id, action as "pause");
    const after = await getRun(id);
    return NextResponse.json({ status: after?.status ?? run.status, active: isRunActive(id) });
  } catch (err) {
    return jsonError(messageOf(err), err instanceof RunStateError ? 409 : 500);
  }
}
