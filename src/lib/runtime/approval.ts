import type { WorkflowSpec, WorkflowStep } from "@/lib/workflow/schema";
import { createReview, hashContent, reviewsFor } from "@/lib/store";

/** What the person is shown, and therefore exactly what their approval covers. */
function describeAction(step: WorkflowStep, spec: WorkflowSpec, inputs: Record<string, unknown>, url: string, target: string) {
  const fields = spec.inputs.map((i) => `${i.label}: ${String(inputs[i.id] ?? "")}`).join("\n");
  const fixed = step.bindings.map((b) => b.value).filter(Boolean).join(", ");
  const verb = step.kind === "upload" ? "Upload a file to" : step.kind === "press" ? "Press Enter in" : step.kind === "select" ? "Choose in" : step.kind === "drag" ? "Drag" : "Click";
  const action = `${verb}: ${target}${fixed ? `\nValue: ${fixed}` : ""}`;
  return { stepId: step.id, subject: step.label, body: `On ${new URL(url).origin}\n${action}\n\n${fields || "No values."}` };
}

export async function approvalState(
  runId: string,
  batchItemId: string | null,
  step: WorkflowStep,
  spec: WorkflowSpec,
  inputs: Record<string, unknown>,
  url: string,
  target: string,
): Promise<"none" | "pending" | "approved" | "rejected"> {
  const mine = (await reviewsFor(runId, batchItemId)).filter(
    (r) => r.kind === "structured-change" && r.payload.stepId === step.id,
  );
  const latest = mine.at(-1);
  if (!latest) return "none";
  if (latest.status === "rejected") return "rejected";
  const now = describeAction(step, spec, inputs, url, target);
  if (latest.payload.body !== now.body || latest.payload.subject !== now.subject) return "none"; // something changed
  return latest.status === "approved" && latest.approvedHash === latest.contentHash ? "approved" : "pending";
}

export async function requestApproval(
  runId: string,
  batchItemId: string | null,
  step: WorkflowStep,
  spec: WorkflowSpec,
  inputs: Record<string, unknown>,
  url: string,
  target: string,
) {
  const payload = describeAction(step, spec, inputs, url, target);
  await createReview({
    runId,
    batchItemId: batchItemId ?? undefined,
    kind: "structured-change",
    title: `Approve: ${step.label}`,
    recipient: new URL(url).host,
    payload: { ...payload, contentKey: hashContent(payload) },
  });
}
