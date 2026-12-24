import { NextResponse } from "next/server";
import { allSteps, getRun, getSpec, patchBatchItem, patchRun, patchStep, saveSpecVersion } from "@/lib/store";
import { controlRun, RunStateError, startRun } from "@/lib/runtime/runner";
import { jsonError, messageOf, readJson } from "@/lib/api";
import { validateSpec, type Locator } from "@/lib/workflow/schema";

export const dynamic = "force-dynamic";

/**
 * Repair flow. The user must confirm a replacement target (or skip the step).
 * The repaired workflow is saved as a NEW version and the run continues on it.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const run = await getRun(id);
  if (!run) return jsonError("Run not found", 404);

  let body: { stepId?: string; locator?: Locator; action?: "replace" | "skip" | "cancel" };
  try {
    body = await readJson(req);
  } catch {
    return jsonError("Invalid JSON body");
  }
  if (!body.stepId) return jsonError("stepId is required");
  const action = body.action ?? "replace";
  if (!["replace", "skip", "cancel"].includes(action)) return jsonError("action must be replace, skip or cancel");
  if (run.status === "cancelled") return jsonError("This run was cancelled.", 409);
  if (["completed", "rejected", "preflight-blocked"].includes(run.status)) return jsonError(`A ${run.status} run has nothing to repair.`, 409);
  if (["queued", "running"].includes(run.status)) return jsonError("Wait for the run to stop before repairing it.", 409);

  try {
    const spec = await getSpec(run.workflowId, run.workflowVersion);
    if (!spec) return jsonError("Workflow version not found", 404);
    const steps = await allSteps(id);
    const row = steps.find((s) => s.stepId === body.stepId && s.status === "failed") ?? steps.find((s) => s.stepId === body.stepId);
    if (!row) return jsonError("Step not found in this run", 404);
    // Skipping or replacing a step that did not fail would rewrite what actually happened.
    if (action !== "cancel" && row.status !== "failed") return jsonError("Only a step that failed can be repaired.", 409);

    if (action === "skip") {
      await patchStep(row.id, { status: "skipped", error: null, finishedAt: new Date() });
      // The row goes on from its next step; the runner decides how the run ends.
      if (row.batchItemId) await patchBatchItem(row.batchItemId, { status: "pending", error: null, finishedAt: null });
      await patchRun(id, { status: "queued", error: null });
      void startRun(id);
      return NextResponse.json({ ok: true, action: "skip" });
    }

    if (action === "cancel") {
      await controlRun(id, "cancel");
      return NextResponse.json({ ok: true, action: "cancel" });
    }

    if (!body.locator) return jsonError("locator is required for replace");

    const nextSpec = structuredClone(spec);
    const step = nextSpec.steps.find((s) => s.id === body.stepId);
    if (!step) return jsonError("Step not in workflow", 404);
    step.locators = [body.locator, ...step.locators.filter((l) => !(l.strategy === body.locator!.strategy && l.value === body.locator!.value))];
    if (step.ambiguity) step.ambiguity = { ...step.ambiguity, resolved: true };
    nextSpec.provenance = {
      ...nextSpec.provenance,
      notes: [...nextSpec.provenance.notes, `Repaired locator for ${step.id} after a run against a changed page.`],
    };

    const validated = validateSpec(nextSpec);
    if (!validated.ok) return jsonError(`Repaired workflow invalid: ${validated.errors.join("; ")}`, 422);

    const saved = await saveSpecVersion(run.workflowId, validated.spec, `Repaired locator on ${step.id}`, { keepReview: true });
    await patchRun(id, { workflowVersion: saved.version, status: "queued", error: null });

    const fresh = await allSteps(id);
    for (const r of fresh.filter((s) => s.stepId === body.stepId && s.status === "failed" && s.error?.code === "locator-not-found")) {
      await patchStep(r.id, { status: "pending", error: null, attempts: 0, finishedAt: null });
      if (r.batchItemId) await patchBatchItem(r.batchItemId, { status: "pending", error: null, finishedAt: null });
    }
    void startRun(id);
    return NextResponse.json({ ok: true, action: "replace", newVersion: saved.version });
  } catch (err) {
    return jsonError(messageOf(err), err instanceof RunStateError ? 409 : 500);
  }
}
