"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Panel, StatusChip, Btn, Empty, inputCls } from "@/components/ui";
import { call } from "@/lib/client";

interface Run {
  id: string;
  workflowName: string;
  mode: string;
  status: string;
  csvName: string | null;
  createdAt: string;
  error: { message: string } | null;
}

const FILTERS = [
  { value: "", label: "All", match: () => true },
  { value: "problem", label: "Problems", match: (s: string) => ["failed", "needs-attention", "interrupted", "preflight-blocked", "paused"].includes(s) },
  { value: "review", label: "Waiting for review", match: (s: string) => s === "awaiting-review" },
  { value: "done", label: "Completed", match: (s: string) => s === "completed" },
  { value: "rejected", label: "Rejected", match: (s: string) => s === "rejected" },
];

export default function HistoryPage() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setRuns((await call<{ runs: Run[] }>("/api/runs")).runs);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 4000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const remove = async (id: string) => {
    if (!window.confirm("Delete this run and its results? This cannot be undone.")) return;
    try {
      await call(`/api/runs/${id}`, undefined, "DELETE");
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const match = FILTERS.find((f) => f.value === filter)!.match;
  const shown = (runs ?? []).filter((r) => match(r.status) && `${r.workflowName} ${r.csvName ?? ""}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <main className="space-y-6 pt-7">
      <div>
        <h1 className="text-[1.75rem] font-semibold leading-tight">History</h1>
        <p className="mt-1 text-sm text-[var(--ink-soft)]">Everything that has been run, newest first.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="w-64">
          <input className={inputCls} aria-label="Search history" placeholder="Search by name" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="w-52">
          <select className={inputCls} aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
        </div>
      </div>
      {error && <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {runs && !shown.length ? (
        <Empty title={runs.length ? "Nothing matches" : "No runs yet"} body={runs.length ? "Try another search or filter." : "Run a workflow and it shows up here."} />
      ) : (
        <Panel>
          <ul className="divide-y divide-[var(--line)]">
            {!runs && <li className="px-5 py-6 text-sm text-[var(--ink-soft)]">{error ? "Your history could not be loaded. Trying again…" : "Loading…"}</li>}
            {shown.map((r) => (
              <li key={r.id} data-testid="history-row" className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/runs/${r.id}`} className="text-sm font-medium hover:underline">{r.workflowName}</Link>
                  <p className="truncate text-xs text-[var(--ink-soft)]">
                    {new Date(r.createdAt).toLocaleString()} · {r.mode === "batch" ? (r.csvName ?? "List") : "One record"}
                    {r.error ? ` · ${r.error.message}` : ""}
                  </p>
                </div>
                <StatusChip status={r.status} />
                <Btn variant="quiet" onClick={() => void remove(r.id)}>Delete</Btn>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </main>
  );
}
