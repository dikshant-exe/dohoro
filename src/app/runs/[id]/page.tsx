"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { call } from "@/lib/client";
import { Panel, PanelHead, StatusChip, Btn, Notice, PageHeader, statusLabel } from "@/components/ui";

const ERROR_TITLE: Record<string, string> = {
  "partial-failure": "Some rows need attention",
  "no-eligible-rows": "No row could be run",
  "some-rejected": "Finished, with rows you rejected",
  rejected: "Rejected by you",
  "browser-unavailable": "The browser could not start",
  "review-required": "Review the workflow first",
};

interface StepRow {
  id: string;
  stepId: string;
  actionKind: string;
  status: string;
  attempts: number;
  index: number;
  batchItemId: string | null;
  output: Record<string, unknown> | null;
  error: { code: string; message: string; hint?: string; evidence?: unknown } | null;
  evidence: Record<string, unknown> | null;
  startedAt: string | null;
  finishedAt: string | null;
}
interface Item {
  id: string;
  rowIndex: number;
  rowKey: string | null;
  status: string;
  input: Record<string, string>;
  output: Record<string, unknown> | null;
  error: { code: string; message: string; hint?: string } | null;
}
interface Review {
  id: string;
  status: string;
  title: string;
  recipient: string | null;
  batchItemId: string | null;
  payload: Record<string, unknown>;
}
interface RunState {
  run: { id: string; workflowId: string; status: string; mode: string; workflowVersion: number; csvName: string | null; error: { code: string; message: string; hint?: string } | null; startedAt: string | null; finishedAt: string | null; input: Record<string, unknown> };
  workflow: { name: string; currentVersion: number } | null;
  steps: StepRow[];
  items: Item[];
  reviews: Review[];
  reviewCount?: number;
  spec: { steps: { id: string; label: string }[] } | null;
  execution: { active: boolean; interrupted: boolean; mode: string };
}

const STEP_TONE: Record<string, string> = {
  completed: "border-emerald-300 bg-emerald-50",
  running: "border-[var(--accent)] bg-amber-50",
  failed: "border-red-300 bg-red-50",
  uncertain: "border-orange-300 bg-orange-50",
  "awaiting-review": "border-amber-300 bg-amber-50",
  pending: "border-[var(--line)] bg-white",
  skipped: "border-stone-200 bg-stone-50",
  cancelled: "border-stone-200 bg-stone-50",
};

export default function CockpitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [state, setState] = useState<RunState | null>(null);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState("");
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const busy = useRef(true);
  const large = useRef(false);

  const load = useCallback(async () => {
    try {
      const data = await call<RunState>(`/api/runs/${id}${selectedItem ? `?item=${selectedItem}` : ""}`);
      setState(data);
      setLoadFailed("");
      busy.current = ["queued", "running"].includes(data.run.status);
      large.current = data.items.length > 200;
    } catch (err) {
      setLoadFailed((err as Error).message);
    }
  }, [id, selectedItem]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    // One request at a time; often while a small run is moving, rarely otherwise.
    const tick = async () => {
      await load();
      if (alive) timer = setTimeout(tick, busy.current && !large.current ? 1200 : 5000);
    };
    timer = setTimeout(tick, 0);
    const c = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(c);
    };
  }, [load]);

  const control = async (action: string) => {
    const res = await fetch(`/api/runs/${id}/control`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "Action failed");
    }
    await load();
  };

  const repair = async (stepId: string, locator: unknown, action: "replace" | "skip" | "cancel") => {
    const res = await fetch(`/api/runs/${id}/repair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stepId, locator, action }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "Repair failed");
    }
    await load();
  };

  const [picked, setPicked] = useState<string[]>([]);
  const retryPicked = async () => {
    const res = await fetch(`/api/runs/${id}/items`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ itemIds: picked }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) setError(d.error ?? "Rerun failed");
    else if (d.skipped?.length) setError(`${d.rerun.length} row(s) rerun. Left alone: ${d.skipped.map((x: { reason: string }) => x.reason).join(" ")}`);
    setPicked([]);
    await load();
  };

  const retryItem = async (itemId: string) => {
    const res = await fetch(`/api/runs/${id}/items/${itemId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "retry" }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "Retry failed");
    }
    await load();
  };

  if (!state) {
    return <main className="pt-10 text-sm text-[var(--ink-soft)]">{loadFailed || error || "Loading run…"}</main>;
  }

  const { run, steps, items, reviews, workflow, execution } = state;
  const labels = new Map(state.spec?.steps.map((s) => [s.id, s.label]));
  const mainSteps = steps.filter((s) => !s.batchItemId);
  const activeItem = items.find((i) => i.id === selectedItem) ?? items[0] ?? null;
  const itemSteps = activeItem ? steps.filter((s) => s.batchItemId === activeItem.id) : [];
  const shownSteps = run.mode === "batch" ? itemSteps : mainSteps;
  const runningStep = shownSteps.find((s) => s.status === "running");
  const repairStep = steps.find((s) => s.status === "failed" && s.error?.code === "locator-not-found");
  const counts = items.reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.status]: (acc[i.status] ?? 0) + 1 }), {});

  const elapsedLabel = (() => {
    const start = run.startedAt ? new Date(run.startedAt).getTime() : now;
    const end = run.finishedAt ? new Date(run.finishedAt).getTime() : now;
    const secs = Math.max(0, Math.round((end - start) / 1000));
    return `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, "0")}s`;
  })();

  return (
    <main className="space-y-6 pt-7">
      <PageHeader title={run.mode === "batch" ? `Batch · ${run.csvName ?? "import.csv"}` : "Single run"} lead={workflow?.name}>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[0.8125rem] text-[var(--ink-soft)]">
          <StatusChip status={run.status} />
          <span>Workflow version {run.workflowVersion}</span>
          <span className="tnum">Elapsed {elapsedLabel}</span>
          {execution.active ? <span className="font-semibold text-[var(--accent)]">Running now</span> : null}
        </div>
      </PageHeader>
      <div className="!mt-4 flex flex-wrap gap-2">
          <Btn variant="ghost" onClick={() => control("pause")} disabled={!execution.active}>Pause</Btn>
          <Btn variant="ghost" onClick={() => control("resume")} disabled={execution.active || !["queued", "paused", "interrupted", "running"].includes(run.status)}>
            {run.status === "queued" ? "Start" : "Resume"}
          </Btn>
          <Btn variant="danger" onClick={() => control("cancel")} disabled={["completed", "cancelled", "failed", "rejected", "preflight-blocked"].includes(run.status)}>Cancel</Btn>
          <Btn variant="ghost" href={`/runs/new?workflowId=${state.run.workflowId}`}>Run again</Btn>
          <Btn variant="ghost" href={`/api/runs/${id}/export`}>Export results</Btn>
          <Btn variant="quiet" href="/inbox">Review inbox</Btn>
      </div>

      {(error || loadFailed) && <Notice tone="bad">{error || loadFailed}</Notice>}

      {execution.interrupted && (
        <div className="rounded-md border border-orange-400 bg-orange-50 px-4 py-3 text-sm text-orange-950">
          <p className="font-medium">This run was interrupted</p>
          <p className="mt-1">
            The execution service is no longer holding this run. Completed steps are persisted and will not replay; resume continues from the
            first unfinished step.
          </p>
          <div className="mt-2">
            <Btn onClick={() => control("resume")}>Resume from checkpoint</Btn>
          </div>
        </div>
      )}

      {repairStep && ["paused", "failed", "needs-attention", "awaiting-review"].includes(run.status) && (
        <div className="rounded-md border border-amber-400 bg-amber-50 p-4">
          <p className="text-sm font-medium text-amber-950">Page changed — a target could not be found</p>
          <p className="mt-1 text-sm text-amber-950">{repairStep.error?.message}</p>
          {repairStep.error?.hint && <p className="mt-1 text-xs text-amber-900">{repairStep.error.hint}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {(
              (repairStep.error as { repair?: { candidates: { label: string; locator: unknown }[] } } | null)?.repair?.candidates ??
              []
            ).map((c, i) => (
              <button
                key={i}
                onClick={() => repair(repairStep.stepId, c.locator, "replace")}
                className="rounded-md border border-amber-400 bg-white px-3 py-2 text-left text-xs font-semibold hover:border-[var(--accent)]"
              >
                Use “{c.label}” as the target
                <span className="block font-mono text-[10px] font-normal text-[var(--ink-soft)]">
                  {(c.locator as { strategy: string; value: string }).strategy}: {(c.locator as { value: string }).value}
                </span>
              </button>
            ))}
            <Btn variant="ghost" onClick={() => repair(repairStep.stepId, undefined, "skip")}>Skip this step</Btn>
            <Btn variant="danger" onClick={() => repair(repairStep.stepId, undefined, "cancel")}>Cancel run</Btn>
          </div>
          <p className="mt-2 text-[11px] text-amber-900">
            Confirming a replacement saves the workflow as a new version and resumes on it. Nothing is replaced automatically.
          </p>
        </div>
      )}

      {run.status === "awaiting-review" && (
        <div className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
          Steps have finished, but nothing is delivered yet. <Link href="/inbox" className="font-medium underline">Open the review inbox</Link> to check,
          approve and deliver each result.
        </div>
      )}

      {run.error && run.status !== "running" && !(repairStep && run.error.code === "locator-not-found") && (
        <div className={`rounded-lg border px-4 py-3 text-sm ${run.status === "completed" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-red-300 bg-red-50 text-red-900"}`}>
          <p className="font-semibold">{ERROR_TITLE[run.error.code] ?? "This run hit a problem"}</p>
          <p className="mt-1">{run.error.message}</p>
          {run.error.hint && <p className="mt-1 text-xs">{run.error.hint}</p>}
        </div>
      )}

      {run.mode === "batch" && (
        <Panel>
          <PanelHead
            title="Batch items"
            note="Conservative concurrency: one row at a time · duplicate key shown per row"
            right={
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(counts).map(([k, v]) => (
                  <span key={k} className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-700">
                    {statusLabel(k)}: {v}
                  </span>
                ))}
              </div>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 text-left text-xs text-[var(--ink-soft)]">
                <tr>
                  <th className="px-4 py-2">Row</th>
                  <th className="px-4 py-2">Key</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Recipient</th>
                  <th className="px-4 py-2">Explanation</th>
                  <th className="px-4 py-2 text-right">
                    <button
                      type="button"
                      disabled={picked.length === 0}
                      onClick={() => void retryPicked()}
                      className="rounded border border-[var(--line)] bg-white px-2 py-1 text-xs font-semibold hover:bg-stone-50 disabled:opacity-40"
                    >
                      Rerun selected{picked.length ? ` (${picked.length})` : ""}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr
                    key={i.id}
                    className={`cursor-pointer border-t border-[var(--line)] ${activeItem?.id === i.id ? "bg-amber-50/60" : "bg-white hover:bg-stone-50"}`}
                    onClick={() => setSelectedItem(i.id)}
                  >
                    <td className="px-4 py-2.5 tabular-nums">
                      {run.status !== "cancelled" && ["failed", "interrupted", "awaiting-review", "cancelled"].includes(i.status) && (
                        <input
                          type="checkbox"
                          aria-label={`Select row ${i.rowIndex + 2} to rerun`}
                          className="mr-2 align-middle"
                          checked={picked.includes(i.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setPicked(e.target.checked ? [...picked, i.id] : picked.filter((x) => x !== i.id))}
                        />
                      )}
                      {i.rowIndex + 2}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-medium">{i.rowKey}</td>
                    <td className="px-4 py-2.5"><StatusChip status={i.status} /></td>
                    <td className="px-4 py-2.5 font-mono text-xs">{(i.output?.to as string) ?? i.input.recipient ?? "—"}</td>
                    <td className="max-w-md px-4 py-2.5 text-xs text-[var(--ink-soft)]">
                      {i.error?.message ?? (i.status === "awaiting-review" ? "Waiting for your approval" : "")}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {["failed", "interrupted", "awaiting-review"].includes(i.status) && (
                        <button
                          onClick={(e) => { e.stopPropagation(); retryItem(i.id); }}
                          className="rounded border border-[var(--line)] bg-white px-2 py-1 text-xs font-semibold hover:bg-stone-50"
                        >
                          Rerun
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Panel>
          <PanelHead
            title={run.mode === "batch" ? `Timeline — row ${(activeItem?.rowIndex ?? 0) + 2}` : "Step timeline"}
            note={
              runningStep
                ? `Current action: ${runningStep.actionKind} · started ${runningStep.startedAt ? new Date(runningStep.startedAt).toLocaleTimeString() : "—"}`
                : "No action in flight"
            }
          />
          <ol className="divide-y divide-[var(--line)]">
            {shownSteps.map((s, i) => {
              const dur =
                s.startedAt && s.finishedAt
                  ? `${((new Date(s.finishedAt).getTime() - new Date(s.startedAt).getTime()) / 1000).toFixed(1)}s`
                  : s.startedAt
                    ? `${Math.max(0, (now - new Date(s.startedAt).getTime()) / 1000).toFixed(1)}s so far`
                    : "";
              return (
                <li key={s.id} className={`border-l-2 px-5 py-4 ${STEP_TONE[s.status] ?? "border-[var(--line)] bg-white"}`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-[11px] font-semibold tabular-nums text-[var(--ink-soft)]">{i + 1}</span>
                    <span className="rounded bg-white/70 px-2 py-0.5 text-[10px] font-medium">{s.actionKind}</span>
                    <span className="min-w-0 flex-1 text-sm font-semibold">{labels.get(s.stepId) ?? s.stepId}</span>
                    <StatusChip status={s.status} />
                    {dur && <span className="tnum text-xs text-[var(--ink-soft)]">{dur}</span>}
                    {s.attempts > 1 && <span className="text-[11px] font-medium text-[var(--ink-soft)]">attempt {s.attempts}</span>}
                  </div>
                  {s.error && (
                    <div className="mt-2 rounded border border-red-200 bg-white px-3 py-2">
                      <p className="text-sm text-red-900">{s.error.message}</p>
                      {s.error.hint && <p className="mt-1 text-xs text-red-800">{s.error.hint}</p>}
                    </div>
                  )}
                  {s.output && Object.keys(s.output).length > 0 && (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer py-1 text-xs font-medium text-[var(--ink-soft)]">Output</summary>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-[var(--ink)]">
                        {JSON.stringify(s.output, null, 1)}
                      </pre>
                    </details>
                  )}
                  {s.evidence && (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer py-1 text-xs font-semibold text-[var(--ink-soft)]">Evidence</summary>
                      <pre className="mt-1 overflow-x-auto rounded bg-stone-50 p-2 font-mono text-[10px] text-[var(--ink-soft)]">
                        {JSON.stringify(s.evidence, null, 1)}
                      </pre>
                    </details>
                  )}
                </li>
              );
            })}
            {shownSteps.length === 0 && <li className="px-5 py-6 text-sm text-[var(--ink-soft)]">No steps recorded for this selection yet.</li>}
          </ol>
        </Panel>

        <aside className="space-y-6">
          <Panel>
            <PanelHead title="Outputs as produced" note="Stored with the run, not rendered from a template" />
            <div className="space-y-3 p-5">
              {(state.reviewCount ?? 0) > reviews.length && (
                <p className="text-sm text-[var(--ink-soft)]">
                  Showing {reviews.length} of {state.reviewCount}. All of them are in the <Link href="/inbox" className="underline">review inbox</Link>.
                </p>
              )}
              {reviews.length === 0 && <p className="text-sm text-[var(--ink-soft)]">No outputs yet.</p>}
              {reviews.map((r) => (
                <div key={r.id} className="rounded-md border border-[var(--line)] bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <StatusChip status={r.status} />
                    <Link href={`/inbox?item=${r.id}`} className="text-xs font-semibold text-[var(--accent)] hover:underline">
                      Inspect →
                    </Link>
                  </div>
                  <p className="mt-1.5 truncate text-sm font-semibold">{r.title}</p>
                  <p className="truncate font-mono text-[11px] text-[var(--ink-soft)]">{(r.payload.subject as string) ?? ""}</p>
                  {r.payload.attachments ? (
                    <p className="mt-1 text-[11px] text-[var(--ink-soft)]">
                      {Array.isArray(r.payload.attachments) ? (r.payload.attachments as { label?: string; id?: string }[]).map((a) => a.label ?? a.id).join(", ") : "—"}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          </Panel>

          <Panel>
            <PanelHead title="Run facts" />
            <ul className="space-y-2 p-5 text-xs text-[var(--ink-soft)]">
              <li className="break-all">Run <span className="font-mono text-[var(--ink)]">{run.id}</span></li>
              <li>Workflow version pinned at start: <strong className="text-[var(--ink)]">v{run.workflowVersion}</strong></li>
              <li>Completed steps are checkpointed and never replayed on resume.</li>
              <li>External writes are classified and never retried blindly; ambiguous outcomes are reconciled or sent to review.</li>
              <li>No progress percentage is shown because it cannot be known honestly.</li>
            </ul>
          </Panel>
        </aside>
      </div>
    </main>
  );
}
