import { NextResponse } from "next/server";
import { createRun, createStepRows, createBatchItems, getSpec, listRuns, listWorkflows, patchRun } from "@/lib/store";
import { jsonError, messageOf, readJson } from "@/lib/api";
import { parseCsv, preflight } from "@/lib/csv";
import { limits } from "@/lib/settings";
import { ATTACHMENT_INDEX } from "@/lib/portal/data";
import { applyMapping, duplicateKeyFor, type MappingEntry } from "@/lib/preflight";
import { startRun } from "@/lib/runtime/runner";
import { declaredOnly, validateRunInput } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await listRuns(200);
  const names = new Map((await listWorkflows()).map((w) => [w.id, w.name]));
  return NextResponse.json({
    runs: rows.map((r) => ({
      workflowName: names.get(r.workflowId) ?? "Deleted workflow",
      id: r.id,
      workflowId: r.workflowId,
      workflowVersion: r.workflowVersion,
      mode: r.mode,
      status: r.status,
      source: r.source,
      csvName: r.csvName,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
      error: r.error,
    })),
  });
}

/**
 * Create a run. `start: true` begins execution immediately (application UI);
 * MCP preparation leaves the run queued — preparation never bypasses review.
 */
export async function POST(req: Request) {
  let body: {
    workflowId?: string;
    mode?: "single" | "batch";
    input?: Record<string, unknown>;
    csv?: string;
    mapping?: Record<string, MappingEntry>;
    csvName?: string;
    start?: boolean;
    source?: "app" | "mcp";
    /** Portal harness only: exercise ambiguous writes or a changed page. */
    simulate?: "ambiguous" | "changed";
  };
  try {
    body = await readJson(req);
  } catch {
    return jsonError("Invalid JSON body");
  }
  if (typeof body.workflowId !== "string" || !body.workflowId) return jsonError("workflowId is required");
  if (body.csv !== undefined && typeof body.csv !== "string") return jsonError("csv must be text");
  const spec = await getSpec(body.workflowId);
  if (!spec) return jsonError("Workflow not found", 404);

  if (!spec.provenance.reviewedAt) {
    return jsonError("Review this workflow's inferred mappings before running it.", 409, { code: "review-required" });
  }

  try {
    if ((body.mode ?? "single") === "single") {
      const issues = validateRunInput(spec, (body.input ?? {}) as Record<string, string>);
      if (issues.length) return NextResponse.json({ error: "Input is not valid", issues }, { status: 422 });
      const run = await createRun({
        workflowId: body.workflowId!,
        workflowVersion: spec.version,
        mode: "single",
        input: { ...declaredOnly(spec, (body.input ?? {}) as Record<string, unknown>), ...(body.simulate ? { __simulate: body.simulate } : {}) } as Record<string, unknown>,
        source: body.source ?? "app",
      });
      await createStepRows(run.id, spec);
      if (body.start !== false) void startRun(run.id);
      return NextResponse.json({ runId: run.id, status: run.status });
    }

    if (!body.csv) return jsonError("csv is required for batch mode");
    if (body.csv.includes("\u0000")) return jsonError("That does not look like a CSV text file. Export it again as plain CSV.", 422);
    const parsed = parseCsv(body.csv);
    if (parsed.rows.length === 0) return jsonError(parsed.errors[0]?.message ?? "The file has a header but no rows to run.", 422);
    const maxRows = limits().maxRows;
    if (parsed.rows.length > maxRows) return jsonError(`That file has ${parsed.rows.length} rows. The limit is ${maxRows} at a time. Split it, or raise the limit in Settings.`, 422);
    if (parsed.errors.length) {
      return NextResponse.json({ error: "The CSV could not be parsed", issues: parsed.errors }, { status: 422 });
    }
    const mapping = body.mapping ?? {};
    const { rows, columnMapping } = applyMapping(parsed.rows, mapping);
    const result = preflight({
      rows,
      mapping: columnMapping,
      inputs: spec.inputs.map((i) => ({ id: i.id, label: i.label, type: i.type, required: i.required, pattern: i.pattern })),
      duplicateKey: duplicateKeyFor(parsed.headers),
      attachments: ATTACHMENT_INDEX,
    });

    const issuesByRow = new Map<number, { code: string; message: string; hint?: string }[]>();
    for (const issue of result.issues) {
      const list = issuesByRow.get(issue.rowIndex) ?? [];
      list.push({ code: issue.code, message: issue.message, hint: issue.hint });
      issuesByRow.set(issue.rowIndex, list);
    }

    const run = await createRun({
      workflowId: body.workflowId!,
      workflowVersion: spec.version,
      mode: "batch",
      input: (body.simulate ? { __simulate: body.simulate } : {}) as Record<string, unknown>,
      csvName: body.csvName ?? "clients.csv",
      source: body.source ?? "app",
      status: "queued",
    });

    const items = parsed.rows.map((row, rowIndex) => {
      const errors = issuesByRow.get(rowIndex) ?? [];
      const eligible = result.eligible.find((e) => e.rowIndex === rowIndex);
      if (errors.length) {
        return {
          rowIndex,
          rowKey: eligible?.rowKey ?? Object.values(row).slice(0, 2).join(" · "),
          input: eligible?.input ?? {},
          status: "blocked" as const,
          error: {
            code: errors[0]!.code,
            message: errors.map((e) => e.message).join(" "),
            hint: errors[0]!.hint,
          },
        };
      }
      return {
        rowIndex,
        rowKey: eligible?.rowKey ?? "",
        input: eligible?.input ?? {},
        status: "pending" as const,
        error: null,
      };
    });

    await createBatchItems(run.id, items);
    for (const item of items) {
      if (item.status !== "pending") continue;
      // Step rows are created per item; created lazily by the runner to keep
      // blocked rows free of execution history.
    }

    if (result.eligible.length === 0) {
      await patchRun(run.id, {
        status: "preflight-blocked",
        error: {
          code: "no-eligible-rows",
          message: `All ${parsed.rows.length} rows were blocked by preflight validation.`,
          hint: "Fix the reported row errors in the CSV, then re-import.",
        },
        finishedAt: new Date(),
      });
      return NextResponse.json({ runId: run.id, status: "preflight-blocked", blocked: items.length, eligible: 0 });
    }

    if (body.start !== false) void startRun(run.id);
    return NextResponse.json({
      runId: run.id,
      status: "queued",
      eligible: result.eligible.length,
      blocked: items.length - result.eligible.length,
    });
  } catch (err) {
    return jsonError(messageOf(err), 500);
  }
}
