import { NextResponse } from "next/server";
import { createBatchItems, createRun, deleteRun, createStepRows, getRun, getSpec, listBatchItems, listReviews, listWorkflows, patchRun } from "@/lib/store";
import { controlRun } from "@/lib/runtime/runner";
import { jsonError, messageOf, readJson } from "@/lib/api";
import { parseCsv, preflight } from "@/lib/csv";
import { applyMapping, duplicateKeyFor, suggestMapping, type MappingEntry } from "@/lib/preflight";
import { ATTACHMENT_INDEX } from "@/lib/portal/data";
import { declaredOnly, validateRunInput } from "@/lib/validate";
import { allowed, audit, recentAudit } from "@/lib/mcp-audit";
import { limits } from "@/lib/settings";
import { agentForToken, AGENT_PREFIX } from "@/lib/agents";

export const dynamic = "force-dynamic";

const AGENT_PER_MINUTE = 120;
const hits = new Map<string, number[]>();
/** True while the agent is within its budget for the last minute. */
function agentBudget(id: string): boolean {
  const now = Date.now();
  const recent = (hits.get(id) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= AGENT_PER_MINUTE) {
    hits.set(id, recent);
    return false;
  }
  recent.push(now);
  hits.set(id, recent);
  return true;
}

/**
 * Minimal MCP surface over JSON-RPC 2.0.
 *
 * `prepare_run` validates and creates a run but never starts it: preparation
 * does not bypass the application's review requirements, and external effects
 * stay governed by the same approval policy.
 */

interface JsonRpc {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  { name: "list_workflows", description: "List saved workflows with version and step counts.", inputSchema: { type: "object", properties: {} } },
  {
    name: "describe_workflow",
    description: "Return the input schema, steps, review policy and allowed origins for one workflow.",
    inputSchema: { type: "object", properties: { workflowId: { type: "string" } }, required: ["workflowId"] },
  },
  {
    name: "prepare_run",
    description: "Validate inputs (and optional CSV + column mapping) and create a run in queued state. Does not execute.",
    inputSchema: {
      type: "object",
      properties: {
        workflowId: { type: "string" },
        inputs: { type: "object" },
        csv: { type: "string" },
        mapping: {
          type: "object",
          description: 'How CSV columns fill the inputs: {"<input id>": {"kind": "column", "value": "<column name>"} or {"kind": "fixed", "value": "text with {{column}}"}}. Left out, columns are matched automatically.',
        },
        csvName: { type: "string" },
      },
      required: ["workflowId"],
    },
  },
  { name: "get_run_status", description: "Status, step states and per-item states for a run.", inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"] } },
  { name: "get_run_outputs", description: "Outputs and review decisions produced so far.", inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"] } },
  { name: "cancel_run", description: "Cancel a queued, paused or running run at the next checkpoint.", inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"] } },
];

async function callTool(name: string, args: Record<string, unknown>, agentId?: string): Promise<unknown> {
  /** An agent key sees only the runs that agent prepared. The owner sees all. */
  const myRun = async (id: unknown) => {
    const run = await getRun(String(id ?? ""));
    if (!run || (agentId && run.agentId !== agentId)) throw new Error("Run not found");
    return run;
  };
  switch (name) {
    case "list_workflows": {
      const rows = await listWorkflows();
      return rows.map((w) => ({ id: w.id, name: w.name, version: w.currentVersion, description: w.description }));
    }
    case "describe_workflow": {
      const spec = await getSpec(String(args.workflowId ?? ""));
      if (!spec) throw new Error("Workflow not found");
      return {
        id: spec.id,
        version: spec.version,
        name: spec.name,
        description: spec.description,
        allowedOrigins: spec.allowedOrigins,
        // What you typed while teaching (examples) stays on this computer, as it does in an export.
        inputs: spec.inputs.map(({ example: _e, csvColumn: _c, help: _h, ...rest }) => rest),
        steps: spec.steps.map((s) => ({ id: s.id, kind: s.kind, label: s.label, sideEffect: s.sideEffect, excluded: s.excluded })),
        review: spec.review,
        outputs: spec.outputs,
      };
    }
    case "prepare_run": {
      const workflowId = String(args.workflowId ?? "");
      const spec = await getSpec(workflowId);
      if (!spec) throw new Error("Workflow not found");
      const inputs = (args.inputs ?? {}) as Record<string, string>;

      if (args.csv) {
        const parsed = parseCsv(String(args.csv));
        if (parsed.errors.length) throw new Error(`CSV invalid: ${parsed.errors[0]?.message}`);
        if (parsed.rows.length === 0) throw new Error("The file has a header but no rows to run.");
        const maxRows = limits().maxRows;
        if (parsed.rows.length > maxRows) throw new Error(`That file has ${parsed.rows.length} rows. The limit is ${maxRows} at a time.`);
        // Without a mapping the columns are matched the same way the app suggests them.
        const mapping = (args.mapping ?? suggestMapping(parsed.headers, parsed.rows, spec.inputs.map((i) => ({ id: i.id, type: i.type })))) as Record<string, MappingEntry>;
        const { rows, columnMapping } = applyMapping(parsed.rows, mapping);
        const result = preflight({
          rows,
          mapping: columnMapping,
          inputs: spec.inputs.map((i) => ({ id: i.id, label: i.label, type: i.type, required: i.required, pattern: i.pattern })),
          duplicateKey: duplicateKeyFor(parsed.headers),
          attachments: ATTACHMENT_INDEX,
        });
        const run = await createRun({
          workflowId,
          workflowVersion: spec.version,
          mode: "batch",
          csvName: String(args.csvName ?? "imported.csv"),
          source: "mcp",
          agentId,
          status: "queued",
        });
        const blocked = new Map<number, { code: string; message: string; hint?: string }[]>();
        for (const issue of result.issues) {
          const list = blocked.get(issue.rowIndex) ?? [];
          list.push({ code: issue.code, message: issue.message, hint: issue.hint });
          blocked.set(issue.rowIndex, list);
        }
        try {
        await createBatchItems(
          run.id,
          parsed.rows.map((row, rowIndex) => {
            const errors = blocked.get(rowIndex) ?? [];
            const eligible = result.eligible.find((e) => e.rowIndex === rowIndex);
            if (errors.length) {
              return { rowIndex, rowKey: eligible?.rowKey ?? "", input: eligible?.input ?? {}, status: "blocked", error: { code: errors[0]!.code, message: errors.map((e) => e.message).join(" "), hint: errors[0]!.hint } };
            }
            return { rowIndex, rowKey: eligible?.rowKey ?? "", input: eligible?.input ?? {}, status: "pending", error: null };
          }),
        );
        if (result.eligible.length === 0) {
          await patchRun(run.id, {
            status: "preflight-blocked",
            error: { code: "no-eligible-rows", message: `All ${parsed.rows.length} rows were blocked by preflight validation.`, hint: "Fix the reported row errors in the CSV, then import it again." },
            finishedAt: new Date(),
          });
        }
        } catch (err) {
          await deleteRun(run.id).catch(() => {}); // no half-made run is left behind
          throw err;
        }
        return {
          runId: run.id,
          status: result.eligible.length ? "queued" : "preflight-blocked",
          mode: "batch",
          eligible: result.eligible.length,
          blocked: parsed.rows.length - result.eligible.length,
          note: !result.eligible.length
          ? "Every row was blocked, so there is nothing to start. See get_run_status for the reasons."
          : spec.provenance.reviewedAt
          ? "Run is prepared only. Start it from the application; outputs still require review approval."
          : "Run is prepared only. A person must review this workflow's mappings in the application before it can start.",
        };
      }

      const issues = validateRunInput(spec, inputs);
      if (issues.length) throw new Error(`Invalid inputs: ${issues.map((i) => i.message).join(" ")}`);
      const run = await createRun({ workflowId, workflowVersion: spec.version, mode: "single", input: declaredOnly(spec, inputs), source: "mcp", agentId, status: "queued" });
      await createStepRows(run.id, spec);
      return {
        runId: run.id,
        status: "queued",
        mode: "single",
        note: spec.provenance.reviewedAt
          ? "Run is prepared only. Start it from the application; outputs still require review approval."
          : "Run is prepared only. A person must review this workflow's mappings in the application before it can start.",
      };
    }
    case "get_run_status": {
      const run = await myRun(args.runId);
      const items = await listBatchItems(run.id);
      const reviews = await listReviews(run.id);
      return {
        runId: run.id,
        status: run.status,
        mode: run.mode,
        workflowVersion: run.workflowVersion,
        error: run.error,
        items: items.map((i) => ({ row: i.rowIndex + 2, key: i.rowKey, status: i.status, error: i.error })),
        pendingReviews: reviews.filter((r) => r.status === "pending").length,
      };
    }
    case "get_run_outputs": {
      const run = await myRun(args.runId);
      const items = await listBatchItems(run.id);
      const reviews = await listReviews(run.id);
      return {
        runId: run.id,
        outputs: items.map((i) => ({ row: i.rowIndex + 2, output: i.output, status: i.status })),
        reviews: reviews.map((r) => ({ id: r.id, status: r.status, title: r.title, recipient: r.recipient, approved: r.status === "approved" })),
      };
    }
    case "cancel_run": {
      const run = await myRun(args.runId);
      await controlRun(run.id, "cancel");
      const after = await getRun(run.id);
      return { runId: run.id, status: after?.status };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

/** Recent calls by outside agents. Needs the same access as the rest of the app. */
export async function GET(req: Request) {
  // An MCP client asking for a server-to-client stream: this server has none, and the protocol says to answer 405.
  if (req.headers.get("accept")?.includes("text/event-stream")) return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (req.headers.get("authorization")?.startsWith(`Bearer ${AGENT_PREFIX}`)) return jsonError("Agents cannot read the activity log.", 403);
  return NextResponse.json({ recent: recentAudit() });
}

export async function POST(req: Request) {
  // An agent key identifies one agent. Anything else here already passed the app's own gate.
  const bearer = req.headers.get("authorization")?.startsWith("Bearer ") ? req.headers.get("authorization")!.slice(7) : "";
  const agent = bearer.startsWith(AGENT_PREFIX) ? agentForToken(bearer) : null;
  if (bearer.startsWith(AGENT_PREFIX) && !agent) return jsonError("That agent key is not valid. It may have been removed.", 401);
  const who = agent?.name ?? "owner";
  // One noisy agent must not use up the whole allowance: each key gets its own budget.
  if (agent && !agentBudget(agent.id)) return jsonError("This agent is sending too many requests. Slow down and try again in a minute.", 429);
  let rpc: JsonRpc;
  try {
    rpc = await readJson(req);
  } catch {
    return jsonError("Invalid JSON-RPC payload", 400);
  }
  // A notification has no id and gets no reply.
  if (rpc.id === undefined && rpc.method?.startsWith("notifications/")) return new Response(null, { status: 202 });
  const id = rpc.id ?? null;
  const respond = (result: unknown) => NextResponse.json({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string) => NextResponse.json({ jsonrpc: "2.0", id, error: { code, message } });

  try {
    if (rpc.method === "initialize") {
      return respond({ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "dohoro", version: "0.9.0" } });
    }
    if (rpc.method === "ping") return respond({});
    if (rpc.method === "tools/list") return respond({ tools: TOOLS.filter((t) => allowed(t.name, agent)) });
    if (rpc.method === "tools/call") {
      const params = rpc.params ?? {};
      const name = String(params.name ?? "");
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const argNames = Object.keys(args).slice(0, 10);
      const target = typeof args.workflowId === "string" ? args.workflowId.slice(0, 40) : typeof args.runId === "string" ? args.runId.slice(0, 40) : undefined;
      if (!allowed(name, agent)) {
        audit({ tool: name.slice(0, 40), agent: who, outcome: "denied", args: argNames, target });
        return respond({ content: [{ type: "text", text: `Error: "${name.slice(0, 40)}" is turned off for this agent in Dohoro's Settings (Connected agents).` }], isError: true });
      }
      try {
        const result = await callTool(name, args, agent?.id);
        audit({ tool: name, agent: who, outcome: "ok", args: argNames, target });
        // The protocol requires structuredContent to be an object, so the one list is wrapped.
        const structuredContent = Array.isArray(result) ? { workflows: result } : (result as Record<string, unknown>);
        return respond({ content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent });
      } catch (err) {
        audit({ tool: name, agent: who, outcome: "error", args: argNames, target });
        return respond({ content: [{ type: "text", text: `Error: ${messageOf(err)}` }], isError: true });
      }
    }
    return fail(-32601, `Method not found: ${rpc.method}`);
  } catch (err) {
    return fail(-32603, messageOf(err));
  }
}
