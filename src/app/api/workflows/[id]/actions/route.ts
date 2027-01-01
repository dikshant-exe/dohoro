import { NextResponse } from "next/server";
import { confirmReview, duplicateWorkflow, getSpec, getWorkflow } from "@/lib/store";
import { jsonError, messageOf, readJson } from "@/lib/api";
import { withoutAddressData } from "@/lib/workflow/share";
import { findSecrets, stripSecrets, workflowPackageSchema } from "@/lib/workflow/schema";

export const dynamic = "force-dynamic";

/** Duplicate, or export a portable package. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { action?: string; includeRunData?: boolean; includeEvidence?: boolean };
  try {
    body = await readJson(req);
  } catch {
    return jsonError("Invalid JSON body");
  }

  try {
    if (body.action === "confirm-review") {
      return NextResponse.json({ spec: await confirmReview(id) });
    }
    if (body.action === "duplicate") {
      const wf = await duplicateWorkflow(id);
      return NextResponse.json({ workflowId: wf.id });
    }
    if (body.action === "export") {
      const wf = await getWorkflow(id);
      const spec = await getSpec(id);
      if (!wf || !spec) return jsonError("Workflow not found", 404);
      const cleanSpec = stripSecrets(spec);
      delete cleanSpec.provenance.reviewedAt; // approval never travels with a package
      // What you typed while teaching stays on this computer.
      for (const input of cleanSpec.inputs) delete input.example;
      for (const step of cleanSpec.steps) {
        if (step.evidence) delete step.evidence.observedValue;
        if (step.kind === "select") step.expected = { kind: "none", value: "" };
      }
      if (body.includeEvidence === false) for (const step of cleanSpec.steps) delete step.evidence;
      // Search words, names and ids typed into a form end up in addresses.
      const addresses = withoutAddressData(cleanSpec.steps);
      cleanSpec.steps = addresses.value;
      if (addresses.removed) cleanSpec.provenance.notes = [...cleanSpec.provenance.notes, "Details after ? or # were removed from web addresses when this was shared. Check the steps that open a page."];
      const pkg = {
        packageVersion: 1 as const,
        exportedAt: new Date().toISOString(),
        workflows: [cleanSpec],
        includes: {
          runData: false as const,
          credentials: false as const,
          sessionState: false as const,
          evidence: body.includeEvidence !== false,
        },
      };
      const parsed = workflowPackageSchema.safeParse(pkg);
      if (!parsed.success) return jsonError("Export failed validation", 500);
      const stripped = findSecrets(spec);
      return NextResponse.json({ package: parsed.data, strippedSecretKeys: stripped });
    }
    return jsonError("action must be 'confirm-review', 'duplicate' or 'export'");
  } catch (err) {
    return jsonError(messageOf(err), 500);
  }
}
