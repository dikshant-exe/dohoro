"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { call } from "@/lib/client";
import { Panel, PanelHead, StatusChip, Btn, PageHeader, Notice, inputCls } from "@/components/ui";

interface RecEvent {
  seq: number;
  type: string;
  url: string;
  origin: string;
  ts: string;
  value?: string;
  redacted?: boolean;
  redactionReason?: string;
  target?: { tag?: string; name?: string; label?: string; testId?: string; text?: string; href?: string; type?: string };
}

interface RecState {
  id: string;
  status: string;
  title: string;
  startUrl: string | null;
  pairingCode: string;
  events: RecEvent[];
}

const TYPE_LABEL: Record<string, string> = {
  navigate: "Navigate",
  click: "Click",
  fill: "Fill",
  select: "Select",
  submit: "Submit",
  download: "Download",
  extract: "Extract",
  note: "Note",
};

export default function TeachPage() {
  const router = useRouter();
  const [session, setSession] = useState<RecState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("Prepare invoice email for one client");
  const [compiled, setCompiled] = useState<{ workflowId: string } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const poll = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/recordings/${id}`);
      if (!res.ok) return;
      const data: RecState = await res.json();
      setSession(data);
    } catch {
      /* transient */
    }
  }, []);

  // Leaving this page must not orphan a recording: remember it for this tab.
  useEffect(() => {
    const t = setTimeout(() => {
      const id = sessionStorage.getItem("dohoro-recording");
      if (!id) return;
      fetch(`/api/recordings/${id}`)
        .then((r) => (r.ok ? (r.json() as Promise<RecState>) : null))
        .then((d) => {
          if (d && ["recording", "paused", "stopped"].includes(d.status)) setSession((cur) => cur ?? d);
          else sessionStorage.removeItem("dohoro-recording");
        })
        .catch(() => undefined);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!session) return;
    const first = setTimeout(() => poll(session.id), 0);
    timer.current = setInterval(() => poll(session.id), 1000);
    return () => {
      clearTimeout(first);
      if (timer.current) clearInterval(timer.current);
    };
  }, [session?.id, poll, session]);

  const [site, setSite] = useState("");

  async function signIn(action: "open" | "close") {
    setError("");
    try {
      await call("/api/browser", { action, url: site });
    } catch (err) {
      setError(err instanceof TypeError ? "Can’t reach Dohoro." : (err as Error).message);
    }
  }

  async function startOver() {
    if (!session || !window.confirm("Throw away this recording?")) return;
    await control("discard");
    sessionStorage.removeItem("dohoro-recording");
    setSession(null);
    setCompiled(null);
    setError("");
  }

  async function start(mode: "portal" | "browser" = "portal") {
    setBusy(true);
    setError("");
    try {
      const origin = window.location.origin;
      const res = await fetch("/api/recordings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, mode, startUrl: mode === "browser" ? site : `${origin}/portal` }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not start a session");
      sessionStorage.setItem("dohoro-recording", data.id);
      setSession({
        id: data.id,
        status: "recording",
        title,
        startUrl: mode === "browser" ? null : data.openUrl,
        pairingCode: data.pairingCode,
        events: [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function control(action: string) {
    if (!session) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/recordings/${session.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Action failed");
      setSession((s) => (s ? { ...s, status: data.status, events: data.events ?? s.events } : s));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeStep(seq: number) {
    if (!session) return;
    const res = await fetch(`/api/recordings/${session.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ removeSeq: seq }),
    });
    const data = await res.json();
    if (res.ok) setSession((s) => (s ? { ...s, events: data.events } : s));
  }

  async function compile() {
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/recordings/${session.id}/compile`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: title }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Compilation failed");
      sessionStorage.removeItem("dohoro-recording");
      setCompiled({ workflowId: data.workflowId });
      setTimeout(() => router.push(`/workflows/${data.workflowId}`), 600);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  const portalUrl = session?.startUrl ?? `${typeof window !== "undefined" ? window.location.origin : ""}/portal`;

  const stage = !session ? 0 : session.status === "stopped" ? 2 : 1;

  return (
    <main className="space-y-6 pt-7">
      <PageHeader title="Teach a task" lead="Do the task once while Dohoro watches. Passwords, cookies and sign-in headers are never recorded.">
        <ol className="mt-4 flex flex-wrap gap-2 text-[0.8125rem]">
          {["Start", "Do the task, then stop", "Turn it into a workflow"].map((label, i) => (
            <li key={label} aria-current={stage === i ? "step" : undefined} className={`rounded-full border px-3 py-1 ${stage === i ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line)] text-[var(--ink-soft)]"}`}>
              {i + 1}. {label}
            </li>
          ))}
        </ol>
      </PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="space-y-6">
        <Panel>
          <PanelHead
            title="Session controls"
            note={session ? `Session ${session.id.slice(0, 8)} · pairing code ${session.pairingCode}` : "No active session"}
            right={session ? <StatusChip status={session.status === "recording" ? "recording" : session.status === "stopped" ? "stopped" : "paused"} /> : undefined}
          />
          <div className="space-y-4 p-5">
            {!session ? (
              <>
                <label className="block">
                  <span className="text-xs font-medium text-[var(--ink-soft)]">Session title</span>
                  <input className={`${inputCls} mt-1`} value={title} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <div className="flex flex-wrap gap-2">
                  <Btn onClick={() => start("portal")} disabled={busy}>Start recording</Btn>
                  <Btn href="/portal" variant="ghost">Browse the portal first</Btn>
                </div>
                <div className="space-y-2 rounded-md border border-[var(--line)] p-4">
                  <p className="text-sm font-semibold">Or record a real website</p>
                  <input className={inputCls} aria-label="Website address" placeholder="example.com/page-where-the-task-starts" value={site} onChange={(e) => setSite(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    <Btn onClick={() => start("browser")} disabled={busy || !site.trim()}>Record this website</Btn>
                    <Btn variant="ghost" onClick={() => signIn("open")} disabled={!site.trim()}>Sign in first</Btn>
                    <Btn variant="quiet" onClick={() => signIn("close")}>Close browser</Btn>
                  </div>
                  <p className="text-xs text-[var(--ink-soft)]">
                    A Chrome or Edge window opens with its own saved profile. Sign in once, close it, then record. Passwords are never recorded.
                  </p>
                </div>
                <details className="rounded-lg border border-[var(--line)] bg-[var(--bg-sunken)] p-4 text-[0.8125rem] leading-relaxed" open>
                  <summary className="font-semibold">Practice run on the sample portal</summary>
                  <ol className="mt-2 list-decimal space-y-1 pl-4">
                    <li>Press <strong>Start recording</strong> — the indicator turns red.</li>
                    <li>Open the sample portal and pick <strong>Aurora Bakery → INV-1041 → Prepare invoice email</strong>.</li>
                    <li>Type the recipient, subject and message, choose the invoice PDF, then press <strong>Create draft</strong>.</li>
                    <li>Return here, stop the recording, and compile it into a workflow.</li>
                  </ol>
                </details>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {session.status === "recording" && (
                  <span className="flex items-center gap-2 rounded-md bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                    <span className="rec-dot h-2 w-2 rounded-full bg-red-600" /> Recording
                  </span>
                )}
                {session.status === "paused" && (
                  <span className="rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">Paused</span>
                )}
                <Btn onClick={() => control("pause")} disabled={busy || session.status !== "recording"} variant="ghost">Pause</Btn>
                <Btn onClick={() => control("resume")} disabled={busy || session.status !== "paused"} variant="ghost">Resume</Btn>
                <Btn onClick={() => control("stop")} disabled={busy || session.status === "stopped"} variant="danger">Stop</Btn>
                <Btn onClick={startOver} disabled={busy} variant="quiet">Discard and start over</Btn>
                {session.startUrl && <a
                  href={portalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto rounded-md bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-white hover:brightness-110"
                >
                  Open portal to demonstrate ↗
                </a>}
                {!session.startUrl && <span className="ml-auto text-sm">Do the task in the Dohoro browser window, then press Stop.</span>}
              </div>
            )}
            {error && <Notice tone="bad">{error}</Notice>}
          </div>
        </Panel>

        <Panel>
          <PanelHead
            title="Live timeline"
            note={session ? `${session.events.length} action(s) captured · supported browser actions only` : "Actions appear here as you demonstrate"}
          />
          <div className="p-5">
            {!session || session.events.length === 0 ? (
              <p className="text-sm text-[var(--ink-soft)]">Nothing recorded yet. Open the portal and interact with the page.</p>
            ) : (
              <ol className="space-y-2">
                {session.events.map((e, i) => (
                  <li key={e.seq} className="rise flex items-start gap-3 rounded-md border border-[var(--line)] bg-white px-3.5 py-2.5">
                    <span className="mt-0.5 w-6 shrink-0 text-right text-[11px] font-semibold tabular-nums text-[var(--ink-soft)]">{i + 1}</span>
                    <span className="mt-0.5 w-16 shrink-0 rounded bg-stone-100 px-1.5 py-0.5 text-center text-[10px] font-medium text-stone-600">
                      {TYPE_LABEL[e.type] ?? e.type}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {e.target?.label || e.target?.name || e.target?.text || e.target?.testId || e.target?.tag || "page"}
                        {e.target?.href ? <span className="text-[var(--ink-soft)]"> → {e.target.href}</span> : null}
                      </p>
                      <p className="truncate text-xs text-[var(--ink-soft)]">
                        {new URL(e.url).pathname}
                        {e.redacted ? (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                            masked · {e.redactionReason ?? "sensitive"}
                          </span>
                        ) : e.value !== undefined && e.type !== "navigate" && e.type !== "click" ? (
                          <span className="ml-2 text-stone-500">“{e.value.slice(0, 60)}”</span>
                        ) : null}
                      </p>
                    </div>
                    <button
                      onClick={() => removeStep(e.seq)}
                      className="shrink-0 rounded px-2 py-1 text-xs font-semibold text-[var(--ink-soft)] hover:bg-red-50 hover:text-red-700"
                      title="Remove this action from the recording"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Panel>
      </div>

      <aside className="space-y-6">
        <Panel>
          <PanelHead title="Compile" note="Deterministic rules only — no invented steps" />
          <div className="space-y-3 p-5">
            <Btn onClick={compile} disabled={!session || session.events.length === 0 || session.status === "recording" || busy} className="w-full">
              {compiled ? "Compiled ✓" : "Compile into workflow"}
            </Btn>
            {session?.status === "recording" && (
              <p className="text-xs text-[var(--ink-soft)]">Stop the recording before compiling.</p>
            )}
            {compiled && <p className="text-xs font-semibold text-emerald-700">Workflow created — opening the studio…</p>}
            <p className="text-xs leading-relaxed text-[var(--ink-soft)]">
              Compilation maps each observed action to an allowlisted step, extracts candidate parameters from the values you typed, and marks
              anything ambiguous for review.
            </p>
          </div>
        </Panel>

        <Panel>
          <PanelHead title="Chrome extension (optional)" note="For recording another local page" />
          <div className="space-y-2 p-5 text-xs leading-relaxed text-[var(--ink-soft)]">
            <p>
              The sample portal records by itself. For another local page, load the unpacked{" "}
              <code className="rounded bg-stone-100 px-1">extension/</code> folder in Chrome and enter this code:
            </p>
            <p className="select-all rounded-md border border-[var(--line)] bg-white px-3 py-2 font-mono text-sm text-[var(--ink)]">
              {session?.pairingCode ?? "— start a session to get a code —"}
            </p>
          </div>
        </Panel>

        <Panel>
          <PanelHead title="What is never recorded" />
          <ul className="space-y-1.5 p-5 text-xs text-[var(--ink-soft)]">
            {[
              "Password and secret input values",
              "Cookies, local storage, session storage",
              "Authorization headers or bearer tokens",
              "Any field whose name matches a sensitive pattern",
            ].map((t) => (
              <li key={t} className="flex gap-2">
                <span className="text-[var(--accent)]">✕</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </aside>
      </div>
    </main>
  );
}
