"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Panel, PanelHead, Btn, Notice, PageHeader, Empty, inputCls } from "@/components/ui";
import { call } from "@/lib/client";

interface Wf {
  id: string;
  name: string;
  description: string;
  currentVersion: number;
  stepCount: number;
  inputCount: number;
  allowedOrigins: string[];
  updatedAt: string;
}

export default function LibraryPage() {
  const router = useRouter();
  const [workflows, setWorkflows] = useState<Wf[] | null>(null);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    call<{ workflows?: Wf[] }>("/api/workflows")
      .then((d) => setWorkflows(d.workflows ?? []))
      .catch((e: Error) => setError(`Could not load your workflows. ${e.message}`));
  }, []);

  useEffect(load, [load]);

  const act = async (id: string, action: "duplicate" | "export") => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/workflows/${id}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Action failed");
      if (action === "duplicate") {
        setMessage("Duplicated.");
        load();
      } else {
        const blob = new Blob([JSON.stringify(data.package, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${(data.package.workflows[0]?.name ?? "workflow").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.doneonce.json`;
        a.click();
        URL.revokeObjectURL(url);
        setMessage(
          data.strippedSecretKeys.length
            ? `Exported package. Stripped secret-looking fields: ${data.strippedSecretKeys.join(", ")}`
            : "Exported package. Credentials, session state and run data are excluded by construction.",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (w: Wf) => {
    if (!window.confirm(`Delete "${w.name}" and its run history? This cannot be undone.`)) return;
    setError("");
    const res = await fetch(`/api/workflows/${w.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return setError((await res?.json().catch(() => null))?.error ?? "Could not delete it.");
    setMessage("Deleted.");
    load();
  };

  const importFile = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await fetch("/api/workflows", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Import failed");
      setMessage(
        data.strippedSecretKeys?.length
          ? `Imported. Stripped: ${data.strippedSecretKeys.join(", ")}`
          : "Imported workflow package.",
      );
      load();
      if (data.workflowId) router.push(`/workflows/${data.workflowId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const filtered = (workflows ?? []).filter(
    (w) =>
      w.name.toLowerCase().includes(query.toLowerCase()) ||
      w.description.toLowerCase().includes(query.toLowerCase()) ||
      w.allowedOrigins.join(" ").toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <main className="space-y-6 pt-7">
      <PageHeader
        title="Workflows"
        lead="Open, copy, or share a workflow as a file. Passwords, keys and run history are never included."
        actions={
          <>
            <label className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-[var(--line-strong)] bg-[var(--bg-raised)] px-3.5 text-sm font-medium hover:bg-[var(--bg-sunken)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--accent)]">
              Import package
              <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
            </label>
            <Btn href="/teach">Teach a task</Btn>
          </>
        }
      />

      <input className={`${inputCls} max-w-md`} placeholder="Search workflows…" aria-label="Search workflows" value={query} onChange={(e) => setQuery(e.target.value)} />

      {message && <Notice tone="ok">{message}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}

      <Panel>
        <PanelHead title={workflows ? `${filtered.length} ${filtered.length === 1 ? "workflow" : "workflows"}` : "Workflows"} note="Every edit saves a new version" />
        <ul className="divide-y divide-[var(--line)]">
          {!workflows && !error && <li className="px-5 py-6 text-sm text-[var(--ink-soft)]">Loading…</li>}
          {workflows && filtered.length === 0 && (
            <li>
              <Empty icon="flow" title={query ? `No workflows match “${query}”` : "No workflows yet"} body={query ? "Try a different word, or clear the search." : "Teach a task, or import a package someone shared with you."} />
            </li>
          )}
          {filtered.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
              <div className="min-w-0 flex-1 basis-72">
                <div className="flex flex-wrap items-center gap-2">
                  <a href={`/workflows/${w.id}`} className="text-base font-semibold hover:text-[var(--accent)]">{w.name}</a>
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600">
                    v{w.currentVersion}
                  </span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[0.8125rem] text-[var(--ink-soft)]">{w.description}</p>
                <p className="mt-0.5 text-[11px] text-[var(--ink-soft)]">
                  {w.stepCount} steps · {w.inputCount} parameters · allowed: {w.allowedOrigins.map((o) => new URL(o).host + new URL(o).pathname).join(", ") || "—"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Btn href={`/workflows/${w.id}`} variant="ghost">Open</Btn>
                <Btn onClick={() => act(w.id, "duplicate")} variant="ghost" disabled={busy}>Duplicate</Btn>
                <Btn onClick={() => act(w.id, "export")} variant="ghost" disabled={busy}>Export</Btn>
                <Btn onClick={() => void remove(w)} variant="quiet" disabled={busy}>Delete</Btn>
                <Btn href={`/runs/new?workflowId=${w.id}`} variant="primary">Run</Btn>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <details className="rounded-xl border border-[var(--line)] bg-[var(--bg-raised)] px-5 py-4 text-sm">
        <summary className="font-semibold">What an exported file contains</summary>
        <div className="mt-3 grid gap-4 text-[var(--ink-soft)] md:grid-cols-2">
          <ul className="space-y-1">
            <li>✓ Workflow identity, version and description</li>
            <li>✓ Input schema and expected formats</li>
            <li>✓ Steps, targets, bindings, retries and checks</li>
            <li>✓ Allowed sites and review rules</li>
          </ul>
          <ul className="space-y-1">
            <li>✗ Passwords, API keys, tokens, cookies</li>
            <li>✗ Run history, outputs and review decisions</li>
            <li>✗ What you typed while teaching</li>
            <li>✗ Mailbox contents and recipient lists</li>
          </ul>
        </div>
      </details>
    </main>
  );
}
