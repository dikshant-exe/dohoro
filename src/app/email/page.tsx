"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Panel, PanelHead, StatusChip, Btn, Field, inputCls } from "@/components/ui";
import { parseCsv, readCsvFile } from "@/lib/csv";
import { call } from "@/lib/client";

interface Message {
  id: string;
  to: string;
  subject: string;
  body: string;
  attachment: string | null;
  status: string;
  contentHash: string;
  error: string | null;
}

export default function EmailPage() {
  const [csv, setCsv] = useState("");
  const [toColumn, setToColumn] = useState("");
  const [attachmentColumn, setAttachmentColumn] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [goal, setGoal] = useState("");
  const [optOut, setOptOut] = useState(true);
  const [expected, setExpected] = useState(false);
  const [files, setFiles] = useState<{ name: string; bytes: number }[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [blocked, setBlocked] = useState<{ line: number; reason: string }[]>([]);
  const [edit, setEdit] = useState<Message | null>(null);
  const [ready, setReady] = useState({ smtp: false, ai: false });
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    const [mail, stored, settings] = await Promise.all([
      call<{ messages: Message[] }>("/api/email"),
      call<{ files: { name: string; bytes: number }[] }>("/api/files"),
      call<{ smtp: unknown; ai: unknown }>("/api/settings"),
    ]);
    setMessages(mail.messages);
    setFiles(stored.files);
    setReady({ smtp: Boolean(settings.smtp), ai: Boolean(settings.ai) });
  }, []);

  useEffect(() => {
    const t = setTimeout(() => load().catch((e) => setError(e.message)), 0);
    return () => clearTimeout(t);
  }, [load]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await load().catch(() => undefined);
      setBusy(false);
    }
  };

  const columns = csv.trim() ? parseCsv(csv).headers : [];
  const to = columns.includes(toColumn) ? toColumn : (columns.find((c) => /mail/i.test(c)) ?? "");
  const drafts = messages.filter((m) => m.status === "draft");
  const approved = messages.filter((m) => m.status === "approved");

  const prepare = () =>
    run(async () => {
      const r = await call<{ added: number; already: number; blocked: { line: number; reason: string }[] }>("/api/email", {
        action: "compose",
        csv,
        toColumn: to,
        attachmentColumn,
        subject,
        body,
        optOut,
      });
      setBlocked(r.blocked);
      setNotice(`${r.added} draft${r.added === 1 ? "" : "s"} ready to check below.${r.already ? ` ${r.already} already on the list, not added again.` : ""} Nothing has been sent.`);
    });

  const send = () => {
    if (!window.confirm(`Send ${approved.length} real email${approved.length === 1 ? "" : "s"} now?`)) return;
    return run(async () => {
      setSending(true);
      const progress = setInterval(() => void load().catch(() => undefined), 1500);
      try {
        const r = await call<{ sent: number; total: number; limitReached?: boolean; dailyLimit?: number }>("/api/email", { action: "send" });
        setNotice(`Sent ${r.sent} of ${r.total}.${r.limitReached ? ` Stopped at your limit of ${r.dailyLimit} emails a day. The rest stay approved; send them tomorrow, or change the limit in Settings.` : ""}`);
      } finally {
        clearInterval(progress);
        setSending(false);
      }
    });
  };

  const downloadResults = () => {
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const rows = [["to", "subject", "status", "note"], ...messages.map((m) => [m.to, m.subject, m.status, m.error ?? ""])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
    a.download = "email-results.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <main className="space-y-6 pt-7">
      <div>
        <h1 className="text-[1.75rem] font-semibold leading-tight">Email</h1>
        <p className="mt-1 text-sm text-[var(--ink-soft)]">One message, filled in for each person on a list. You check them all before anything goes.</p>
      </div>

      {!ready.smtp && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm">
          To send, first add your email account in <Link href="/settings" className="underline">Settings</Link>. You can prepare drafts now.
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel>
          <PanelHead title="1. Your list" note="CSV with a header row, up to 100 people" />
          <div className="space-y-4 p-5">
            <input
              type="file"
              accept=".csv,text/csv"
              aria-label="CSV file"
              className="max-w-full text-sm"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) readCsvFile(file).then((text) => (setError(""), setCsv(text)), (err: Error) => setError(err.message));
              }}
            />
            <textarea
              className={`${inputCls} font-mono text-xs`}
              rows={6}
              aria-label="CSV rows"
              placeholder={"Name,Email\nAsha,asha@example.com"}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Email address column">
                <select className={inputCls} value={to} onChange={(e) => setToColumn(e.target.value)}>
                  <option value="">Choose…</option>
                  {columns.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Attachment column (optional)" hint="Each cell holds a file name from below.">
                <select className={inputCls} value={attachmentColumn} onChange={(e) => setAttachmentColumn(e.target.value)}>
                  <option value="">No attachment</option>
                  {columns.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            </div>
            <div>
              <p className="text-sm font-medium">Files</p>
              <input
                type="file"
                multiple
                aria-label="Upload files"
                className="mt-1 max-w-full text-sm"
                onChange={(e) => {
                  const form = new FormData();
                  for (const f of e.target.files ?? []) form.append("file", f);
                  e.target.value = "";
                  void run(async () => void (await call("/api/files", form)));
                }}
              />
              <ul className="mt-2 space-y-1 text-xs text-[var(--ink-soft)]">
                {files.map((f) => (
                  <li key={f.name} className="flex items-center justify-between gap-2">
                    <span className="truncate">{f.name} · {Math.max(1, Math.round(f.bytes / 1024))} KB</span>
                    <button className="underline" onClick={() => void run(async () => void (await call(`/api/files?name=${encodeURIComponent(f.name)}`, undefined, "DELETE")))}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Panel>

        <Panel>
          <PanelHead title="2. The message" note="Write {Column name} where a value should go" />
          <div className="space-y-4 p-5">
            {ready.ai && (
              <div className="flex gap-2">
                <input className={inputCls} aria-label="What is this email for" placeholder="What is this email for?" value={goal} onChange={(e) => setGoal(e.target.value)} />
                <Btn
                  variant="ghost"
                  disabled={busy || !goal.trim()}
                  className="shrink-0"
                  title="Sends your sentence and the column names to your AI service"
                  onClick={() =>
                    void run(async () => {
                      const draft = await call<{ subject: string; body: string }>("/api/ai", { action: "email", goal, columns });
                      setSubject(draft.subject);
                      setBody(draft.body);
                    })
                  }
                >
                  Draft with AI
                </Btn>
              </div>
            )}
            <Field label="Subject">
              <input className={inputCls} value={subject} onChange={(e) => setSubject(e.target.value)} />
            </Field>
            <Field label="Message">
              <textarea className={inputCls} rows={10} value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={optOut} onChange={(e) => setOptOut(e.target.checked)} />
              <span>Add a line telling people how to stop these emails. Keep this on for newsletters and offers.</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={expected} onChange={(e) => setExpected(e.target.checked)} />
              <span>These people expect to hear from me.</span>
            </label>
            <Btn onClick={() => void prepare()} disabled={busy || !expected || !to || !subject.trim() || !body.trim()}>
              Prepare drafts
            </Btn>
          </div>
        </Panel>
      </div>

      {notice && <p role="status" className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm">{notice}</p>}
      {error && <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {blocked.length > 0 && (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm">
          <p className="font-medium">These rows were left out:</p>
          <ul className="mt-1 text-xs">
            {blocked.map((b) => (
              <li key={b.line}>Line {b.line}: {b.reason}</li>
            ))}
          </ul>
        </div>
      )}

      <Panel>
        <PanelHead
          title="3. Check and send"
          note={`${drafts.length} to check · ${approved.length} approved`}
          right={
            <div className="flex flex-wrap justify-end gap-2">
              {sending && (
                <Btn variant="danger" onClick={() => void call("/api/email", { action: "stop" }).catch((e) => setError(e.message))}>
                  Stop sending
                </Btn>
              )}
              {messages.length > 0 && <Btn variant="quiet" onClick={downloadResults}>Download results</Btn>}
              {messages.some((m) => m.status === "sent") && (
                <Btn variant="quiet" disabled={busy} onClick={() => void run(async () => void (await call("/api/email", { action: "clear-sent" })))}>
                  Clear sent
                </Btn>
              )}
              <Btn
                variant="ghost"
                disabled={busy || !drafts.length}
                onClick={() => void run(async () => void (await call("/api/email", { action: "approve", items: drafts.map(({ id, contentHash }) => ({ id, contentHash })) })))}
              >
                Approve all
              </Btn>
              <Btn disabled={busy || !approved.length || !ready.smtp} onClick={() => void send()}>
                {busy ? "Working…" : `Send ${approved.length}`}
              </Btn>
            </div>
          }
        />
        <ul className="divide-y divide-[var(--line)]">
          {!messages.length && <li className="px-5 py-6 text-sm text-[var(--ink-soft)]">No emails yet.</li>}
          {messages.map((m) => (
            <li key={m.id} className="space-y-2 px-5 py-3" data-testid="email-row">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <StatusChip status={m.status === "sent" ? "email-sent" : m.status} />
                <span className="font-medium">{m.to}</span>
                <span className="min-w-0 flex-1 truncate text-[var(--ink-soft)]">{m.subject}</span>
                {m.status !== "sent" && m.status !== "sending" && (
                  <>
                    <Btn variant="quiet" onClick={() => setEdit(m)}>{m.status === "draft" ? "Edit" : "Edit and approve again"}</Btn>
                    <Btn variant="quiet" onClick={() => void run(async () => void (await call("/api/email", { action: "remove", id: m.id })))}>Remove</Btn>
                  </>
                )}
              </div>
              {m.error && <p className="text-xs text-red-800">{m.error}</p>}
              {edit?.id === m.id ? (
                <div className="space-y-2">
                  <input className={inputCls} aria-label="To" value={edit.to} onChange={(e) => setEdit({ ...edit, to: e.target.value })} />
                  <input className={inputCls} aria-label="Edit subject" value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} />
                  <textarea className={inputCls} rows={8} aria-label="Edit message" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
                  <Btn
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await call("/api/email", { ...edit, action: "edit" });
                        setEdit(null);
                      })
                    }
                  >
                    Save
                  </Btn>
                </div>
              ) : (
                <details className="text-xs">
                  <summary className="cursor-pointer text-[var(--ink-soft)]">Read message{m.attachment ? ` · attached: ${m.attachment}` : ""}</summary>
                  <pre className="mt-2 whitespace-pre-wrap font-sans">{m.body}</pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      </Panel>
    </main>
  );
}
