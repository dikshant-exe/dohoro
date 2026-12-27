"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Panel, PanelHead, Btn, StatusChip, inputCls } from "@/components/ui";
import { call } from "@/lib/client";
import { readCsvFile } from "@/lib/csv";
import type { WorkflowSpec } from "@/lib/workflow/schema";
import type { MappingEntry } from "@/lib/preflight";

interface WfSummary { id: string; name: string; description: string; currentVersion: number; stepCount: number }
interface Issue { rowIndex: number; field: string; code: string; message: string; hint?: string }
interface PreflightResult {
  headers: string[];
  columnTypes: Record<string, string>;
  rowCount: number;
  mapping: Record<string, MappingEntry>;
  issues: Issue[];
  duplicates: { rowKey: string; rowIndexes: number[] }[];
  eligibleCount: number;
  eligible: { rowIndex: number; input: Record<string, string>; rowKey: string }[];
  ok: boolean;
}

const SAMPLE_CSV = `client_name,contact_email,invoice_number,amount_due,due_date,notes
Aurora Bakery,billing@aurorabakery.example,INV-1041,1240.00,2026-03-01,Net 30 — thank you
Blue Ridge Studio,hello@blueridge.example,INV-1042,860.50,2026-03-05,
Blue Ridge Studio,hello@blueridge.example,INV-1042,860.50,2026-03-05,
Cobalt Fitness,accounts@cobaltfitness,INV-1043,415.00,2026-03-10,
Dune & Co,ap@duneco.example,INV-9999,2200.00,2026-03-13,Invoice not raised yet
Everline Media,finance@everlinemedia.example,INV-1045,990.00,2026-03-16,Payment terms extended
`;

function Setup() {
  const router = useRouter();
  const params = useSearchParams();
  const workflowId = params.get("workflowId");

  const [workflows, setWorkflows] = useState<WfSummary[] | null>(null);
  const [spec, setSpec] = useState<WorkflowSpec | null>(null);
  const [mode, setMode] = useState<"single" | "batch">("batch");
  const [single, setSingle] = useState<Record<string, string>>({});
  const [csv, setCsv] = useState("");
  const [csvName, setCsvName] = useState("clients.csv");
  const [pf, setPf] = useState<PreflightResult | null>(null);
  const [mapping, setMapping] = useState<Record<string, MappingEntry>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call<{ workflows?: WfSummary[] }>("/api/workflows").then((d) => setWorkflows(d.workflows ?? [])).catch((e: Error) => setError(`Could not load your workflows. ${e.message}`));
  }, []);

  useEffect(() => {
    if (!workflowId) return;
    fetch(`/api/workflows/${workflowId}`)
      .then((r) => r.json())
      .then((d) => {
        if (!d.spec) return setError(d.error ?? "Workflow not found");
        setSpec(d.spec);
        const defaults: Record<string, string> = {};
        for (const i of d.spec.inputs) defaults[i.id] = i.example ?? "";
        setSingle(defaults);
      })
      .catch(() => setError("Could not load this workflow. Check that Dohoro is still running."));
  }, [workflowId]);

  const runPreflight = useCallback(
    async (text: string, name: string, existing?: Record<string, MappingEntry>) => {
      if (!workflowId) return;
      setCsv(text);
      setCsvName(name);
      const res = await fetch("/api/preflight", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workflowId, csv: text, mapping: existing ?? mapping }),
      }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!res?.ok || !data) {
        setError(data?.error ?? "Could not check the file. Is Dohoro still running?");
        return;
      }
      setError("");
      setPf(data);
      setMapping(existing ?? data.mapping);
    },
    [workflowId, mapping],
  );

  const onFile = (file: File) => {
    readCsvFile(file).then((text) => runPreflight(text, file.name), (e: Error) => setError(e.message));
  };

  const startRun = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          mode === "single"
            ? { workflowId, mode: "single", input: single, start: true }
            : { workflowId, mode: "batch", csv, mapping, csvName, start: true },
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.issues) setError(data.issues.map((i: { message: string }) => i.message).join(" "));
        else setError(data.error ?? "Could not start the run");
        return;
      }
      router.push(`/runs/${data.runId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const issuesByRow = useMemo(() => {
    const map = new Map<number, Issue[]>();
    for (const i of pf?.issues ?? []) {
      const list = map.get(i.rowIndex) ?? [];
      list.push(i);
      map.set(i.rowIndex, list);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [pf]);

  const downloadTemplate = () => {
    if (!spec) return;
    const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const text = [spec.inputs.map((i) => i.id), spec.inputs.map((i) => i.example ?? "")].map((r) => r.map(cell).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = "template.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (workflowId && !spec && error) {
    return (
      <main className="space-y-4 pt-7">
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>
        <Btn href="/runs/new" variant="ghost">Choose another workflow</Btn>
      </main>
    );
  }

  if (!workflowId) {
    return (
      <main className="space-y-6 pt-7">
        <div>
          <h1 className="text-[1.75rem] font-semibold leading-tight">Choose a workflow</h1>
        </div>
        <Panel>
          <div className="divide-y divide-[var(--line)]">
            {error && <p role="alert" className="p-5 text-sm text-red-800">{error}</p>}
            {!workflows && !error && <p className="p-5 text-sm text-[var(--ink-soft)]">Loading…</p>}
            {workflows?.length === 0 && <p className="p-5 text-sm text-[var(--ink-soft)]">No workflows yet — teach a task first.</p>}
            {workflows?.map((w) => (
              <a key={w.id} href={`/runs/new?workflowId=${w.id}`} className="flex items-center justify-between px-5 py-4 hover:bg-stone-50">
                <div>
                  <p className="text-sm font-medium">{w.name}</p>
                  <p className="text-xs text-[var(--ink-soft)]">v{w.currentVersion} · {w.stepCount} steps · {w.description}</p>
                </div>
                <span className="text-xs font-semibold text-[var(--accent)]">Select →</span>
              </a>
            ))}
          </div>
        </Panel>
        <Btn href="/teach" variant="ghost">Teach a task instead</Btn>
      </main>
    );
  }

  return (
    <main className="space-y-6 pt-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[1.75rem] font-semibold leading-tight">{spec?.name ?? "…"}</h1>
          <p className="mt-1 text-sm text-[var(--ink-soft)]">
            {spec ? `${spec.steps.filter((s) => !s.excluded).length} steps · v${spec.version} · review required: ${spec.review.required ? "yes" : "no"}` : "Loading"}
          </p>
        </div>
        <div className="flex gap-1 rounded-lg border border-[var(--line)] bg-white p-1">
          {(["batch", "single"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`rounded-md px-4 py-2 text-sm font-semibold transition ${mode === m ? "bg-[var(--accent)] text-white" : "text-[var(--ink-soft)] hover:text-[var(--ink)]"}`}
            >
              {m === "batch" ? "CSV batch" : "Single record"}
            </button>
          ))}
        </div>
      </div>

      {spec && !spec.provenance.reviewedAt && (
        <p className="rounded-md border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          This version has not been reviewed yet, so it cannot run.{" "}
          <a href={`/workflows/${workflowId}`} className="font-medium underline">Review the inferred mappings</a>.
        </p>
      )}

      {error && <p className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}

      {mode === "single" && spec && (
        <Panel>
          <PanelHead title="Inputs" note="Generated from the workflow input schema" />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            {spec.inputs.map((i) => (
              <label key={i.id} className="block">
                <span className="text-xs font-medium text-[var(--ink-soft)]">
                  {i.label} {i.required && <span className="text-[var(--accent)]">*</span>}
                </span>
                {i.type === "text" ? (
                  <textarea
                    className={`${inputCls} mt-1`}
                    rows={4}
                    value={single[i.id] ?? ""}
                    onChange={(e) => setSingle((s) => ({ ...s, [i.id]: e.target.value }))}
                  />
                ) : (
                  <input
                    className={`${inputCls} mt-1`}
                    type={i.type === "email" ? "email" : i.type === "number" ? "number" : i.type === "date" ? "date" : "text"}
                    value={single[i.id] ?? ""}
                    onChange={(e) => setSingle((s) => ({ ...s, [i.id]: e.target.value }))}
                  />
                )}
                <span className="mt-1 block text-xs text-[var(--ink-soft)]">
                  {i.help ?? (i.example ? `Observed example: ${i.example.slice(0, 70)}` : `type ${i.type}`)}
                </span>
              </label>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-[var(--line)] px-5 py-4">
            <p className="text-xs text-[var(--ink-soft)]">Outputs go to the review inbox before anything is delivered.</p>
            <Btn onClick={startRun} disabled={busy}>Run once</Btn>
          </div>
        </Panel>
      )}

      {mode === "batch" && (
        <>
          <Panel>
            <PanelHead
              title="1 · Import a client CSV"
              note="Parsed locally; nothing is uploaded"
              right={
                <div className="flex flex-wrap gap-2">
                  <label className="cursor-pointer rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-semibold hover:bg-stone-50">
                    Choose file
                    <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
                  </label>
                  <Btn variant="ghost" onClick={downloadTemplate} disabled={!spec}>Download template</Btn>
                  {spec?.allowedOrigins.every((o) => /\/\/(127\.0\.0\.1|localhost)/.test(o)) && (
                    <Btn variant="ghost" onClick={() => runPreflight(SAMPLE_CSV, "sample-clients.csv")}>Use sample CSV</Btn>
                  )}
                </div>
              }
            />
            <div className="p-5">
              <textarea
                className={`${inputCls} font-mono text-xs`}
                rows={8}
                placeholder="client_name,contact_email,invoice_number,…"
                value={csv}
                onChange={(e) => setCsv(e.target.value)}
              />
              <div className="mt-2 flex items-center gap-3">
                <Btn variant="ghost" onClick={() => runPreflight(csv, csvName)} disabled={!csv.trim()}>
                  Validate & map columns
                </Btn>
                {pf && <span className="text-xs text-[var(--ink-soft)]">{pf.rowCount} row(s) in {csvName}</span>}
              </div>
            </div>
          </Panel>

          {pf && (
            <>
              <Panel>
                <PanelHead title="2 · Map columns to parameters" note="Fixed values support {{column}} templates — substitution is deterministic" />
                <div className="space-y-3 p-5">
                  {spec?.inputs.map((i) => (
                    <div key={i.id} className="grid gap-3 sm:grid-cols-[200px_1fr]">
                      <div>
                        <p className="text-sm font-medium">{i.label}</p>
                        <p className="text-xs text-[var(--ink-soft)]">{i.type}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <select
                          className={`${inputCls} w-56`}
                          value={mapping[i.id]?.kind === "column" ? `column:${mapping[i.id]!.value}` : `fixed:${mapping[i.id]?.value ?? ""}`}
                          onChange={(e) => {
                            const v = e.target.value;
                            setMapping((m) => ({
                              ...m,
                              [i.id]: v.startsWith("column:") ? { kind: "column", value: v.slice(7) } : m[i.id]?.kind === "fixed" ? m[i.id]! : { kind: "fixed", value: "" },
                            }));
                          }}
                        >
                          <optgroup label="CSV columns">
                            {pf.headers.map((h) => (
                              <option key={h} value={`column:${h}`}>{h} ({pf.columnTypes[h]})</option>
                            ))}
                          </optgroup>
                          <optgroup label="Fixed value">
                            <option value={`fixed:${mapping[i.id]?.kind === "fixed" ? mapping[i.id].value : ""}`}>Fixed value / template…</option>
                          </optgroup>
                        </select>
                        {mapping[i.id]?.kind === "fixed" && (
                          <input
                            className={`${inputCls} min-w-[240px] flex-1`}
                            value={mapping[i.id]!.value}
                            placeholder="e.g. Invoice {{invoice_number}} — payment due"
                            onChange={(e) => setMapping((m) => ({ ...m, [i.id]: { kind: "fixed", value: e.target.value } }))}
                          />
                        )}
                      </div>
                    </div>
                  ))}
                  <div className="flex gap-2 border-t border-[var(--line)] pt-3">
                    <Btn variant="ghost" onClick={() => runPreflight(csv, csvName, mapping)}>Re-run preflight</Btn>
                  </div>
                </div>
              </Panel>

              <Panel>
                <PanelHead
                  title="3 · Validation"
                  note={`${pf.eligibleCount} of ${pf.rowCount} rows eligible`}
                  right={<StatusChip status={pf.issues.length === 0 ? "completed" : pf.eligibleCount > 0 ? "needs-attention" : "preflight-blocked"} />}
                />
                <div className="p-5">
                  {pf.duplicates.length > 0 && (
                    <div className="mb-4 rounded-md border border-amber-400 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                      <p className="font-medium">Duplicate rows detected on the key: {pf.duplicates.map((d) => d.rowKey).join(" · ")}</p>
                      <p className="mt-1">Every occurrence is blocked so a client cannot be contacted twice from one import.</p>
                    </div>
                  )}

                  {issuesByRow.length === 0 ? (
                    <p className="text-sm text-emerald-800">All rows passed preflight.</p>
                  ) : (
                    <ul className="space-y-2">
                      {issuesByRow.map(([rowIndex, issues]) => (
                        <li key={rowIndex} className="rounded-md border border-red-200 bg-red-50 px-4 py-3">
                          <p className="text-xs font-medium text-red-800">
                            Row {rowIndex + 2} · {issues[0]!.code.replace(/-/g, " ")}
                          </p>
                          {issues.map((i, k) => (
                            <p key={k} className="mt-1 text-sm text-red-900">{i.message}</p>
                          ))}
                          {issues[0]?.hint && <p className="mt-1 text-xs text-red-800">{issues[0].hint}</p>}
                        </li>
                      ))}
                    </ul>
                  )}

                  {pf.eligible.length > 0 && (
                    <div className="mt-4">
                      <div className="mt-2 overflow-x-auto rounded-lg border border-[var(--line)]">
                        <table className="w-full text-xs">
                          <thead className="bg-stone-50 text-left text-[var(--ink-soft)]">
                            <tr>
                              <th className="px-3 py-2">Row</th>
                              <th className="px-3 py-2">Key</th>
                              {spec?.inputs.map((i) => <th key={i.id} className="px-3 py-2">{i.label}</th>)}
                            </tr>
                          </thead>
                          <tbody>
                            {pf.eligible.slice(0, 8).map((e) => (
                              <tr key={e.rowIndex} className="border-t border-[var(--line)] bg-white">
                                <td className="px-3 py-2 tabular-nums">{e.rowIndex + 2}</td>
                                <td className="px-3 py-2 font-medium">{e.rowKey}</td>
                                {spec?.inputs.map((i) => <td key={i.id} className="px-3 py-2 font-mono">{(e.input[i.id] ?? "").slice(0, 40)}</td>)}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between border-t border-[var(--line)] px-5 py-4">
                  <p className="text-xs text-[var(--ink-soft)]">
                    Blocked rows keep their errors; eligible rows run with conservative concurrency (1 at a time).
                  </p>
                  <Btn onClick={startRun} disabled={busy || pf.eligibleCount === 0}>
                    {pf.eligibleCount === 0 ? "No eligible rows" : `Run ${pf.eligibleCount} row(s)`}
                  </Btn>
                </div>
              </Panel>
            </>
          )}
        </>
      )}
    </main>
  );
}

export default function RunSetupPage() {
  return (
    <Suspense fallback={<main className="pt-10 text-sm text-[var(--ink-soft)]">Loading…</main>}>
      <Setup />
    </Suspense>
  );
}
