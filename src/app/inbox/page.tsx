"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { call } from "@/lib/client";
import { Panel, StatusChip, Btn, Field, Notice, PageHeader, Empty, inputCls } from "@/components/ui";
import Icon from "@/components/Icon";

interface Review {
  id: string;
  runId: string;
  runStatus: string | null;
  batchItemId: string | null;
  kind: string;
  title: string;
  recipient: string | null;
  payload: {
    to?: string;
    subject?: string;
    body?: string;
    attachments?: { id: string; label: string }[];
    uncertain?: boolean;
    deliveredAt?: string;
    sentAt?: string;
  };
  contentHash: string;
  approvedHash: string | null;
  status: string;
  workflowName: string;
  createdAt: string;
}

type Group = "waiting" | "ready" | "done";
const isAction = (r: Review) => r.kind === "structured-change";
const approvedNow = (r: Review) => r.status === "approved" && r.approvedHash === r.contentHash;

/** Where an item stands, so the list never hides something that still needs you. */
function groupOf(r: Review): Group {
  if (r.payload.sentAt || r.payload.deliveredAt || r.status === "rejected" || r.runStatus === "cancelled") return "done";
  if (r.status === "approved") return isAction(r) ? "done" : "ready";
  return "waiting";
}
const chipOf = (r: Review) => (r.payload.sentAt ? "email-sent" : r.payload.deliveredAt ? "sent" : r.runStatus === "cancelled" ? "cancelled" : r.status);

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 px-5 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-[0.8125rem] font-medium text-[var(--ink-soft)]">{term}</dt>
      <dd className="min-w-0 break-words text-sm">{children}</dd>
    </div>
  );
}

function Inbox() {
  const params = useSearchParams();
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(params.get("item"));
  const [draft, setDraft] = useState<{ subject: string; body: string } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState("");

  const load = useCallback(async () => {
    try {
      const list = (await call<{ reviews?: Review[] }>("/api/inbox")).reviews ?? [];
      setReviews(list);
      setLoadFailed("");
      setSelectedId((cur) => cur ?? list.find((r) => groupOf(r) === "waiting")?.id ?? list[0]?.id ?? null);
    } catch (e) {
      setLoadFailed((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 3000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const selected = reviews?.find((r) => r.id === selectedId) ?? null;

  // Reset the editor and messages only when a different item or new content is shown.
  useEffect(() => {
    const t = setTimeout(() => {
      if (selected) setDraft({ subject: selected.payload.subject ?? "", body: selected.payload.body ?? "" });
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.contentHash]);

  const pick = (id: string) => {
    setSelectedId(id);
    setMessage("");
    setError("");
  };

  const act = async (work: () => Promise<string>) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setMessage(await work());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      await load();
      setBusy(false);
    }
  };

  const decide = (action: "approve" | "reject" | "edit") =>
    act(async () => {
      await call(`/api/inbox/${selected!.id}`, { action, payload: action === "edit" ? draft : undefined });
      if (action === "approve") return isAction(selected!) ? "Approved. The run is carrying on with exactly this action." : "Approved. This approval is bound to the exact recipient, subject, body and attachments you reviewed.";
      if (action === "reject") return "Rejected. Nothing will be sent.";
      return "Edited. Any previous approval is now invalid — review the new content before approving.";
    });

  const deliver = () =>
    act(async () => {
      const r = await call<{ deliveredTo: string }>(`/api/inbox/${selected!.id}/deliver`, {});
      return `Delivered into the simulated mailbox for ${r.deliveredTo}. No real email was sent.`;
    });

  const sendReal = () => {
    if (!selected || !window.confirm(`Send a real email to ${selected.recipient} now?`)) return;
    void act(async () => {
      await call(`/api/inbox/${selected.id}/send`, {});
      return `Sent to ${selected.recipient}.`;
    });
  };

  const groups: { key: Group; title: string; empty?: string }[] = [
    { key: "waiting", title: "Waiting for you", empty: "Nothing waiting for review." },
    { key: "ready", title: "Approved, not sent yet" },
    { key: "done", title: "Decided" },
  ];
  const waiting = reviews?.filter((r) => groupOf(r) === "waiting").length ?? 0;
  const edited = !!selected && !!draft && !isAction(selected) && (draft.subject !== (selected.payload.subject ?? "") || draft.body !== (selected.payload.body ?? ""));
  const closed = !!selected && (selected.runStatus === "cancelled" || !!selected.payload.sentAt || (isAction(selected) && selected.status !== "pending"));
  const attachments = selected?.payload.attachments?.map((a) => a.label).join(", ");

  return (
    <main className="space-y-6 pt-7">
      <PageHeader title="To review" lead="Nothing is sent or saved until you approve it. If you change something, approve it again." />

      {reviews && reviews.length === 0 ? (
        <Panel>
          <Empty icon="review" title="Nothing to review" body="When a run prepares an email or reaches a step that changes something, it stops and waits here." action={<Btn href="/runs/new" variant="ghost">Set up a run</Btn>} />
        </Panel>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <Panel className="overflow-hidden lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
            {!reviews && !loadFailed && <p className="p-5 text-sm text-[var(--ink-soft)]">Loading…</p>}
            {loadFailed && <p role="alert" className="p-5 text-sm text-red-800">Could not load the list. {loadFailed} Trying again…</p>}
            {reviews &&
              groups.map((g) => {
                const list = reviews.filter((r) => groupOf(r) === g.key);
                if (!list.length && !g.empty) return null;
                return (
                  <section key={g.key} aria-label={g.title}>
                    <h2 className="border-b border-[var(--line)] bg-[var(--bg-sunken)] px-4 py-2 text-[0.8125rem] font-semibold">
                      {g.title} <span className="tnum font-normal text-[var(--ink-soft)]">({list.length})</span>
                    </h2>
                    <ul className="divide-y divide-[var(--line)] border-b border-[var(--line)]">
                      {!list.length && <li className="px-4 py-5 text-sm text-[var(--ink-soft)]">{g.empty}</li>}
                      {list.map((r) => (
                        <li key={r.id}>
                          <button
                            type="button"
                            onClick={() => pick(r.id)}
                            aria-current={selectedId === r.id ? "true" : undefined}
                            className={`w-full border-l-[3px] px-4 py-3 text-left ${selectedId === r.id ? "border-l-[var(--accent)] bg-[var(--accent-soft)]" : "border-l-transparent hover:bg-[var(--bg-sunken)]"}`}
                          >
                            <span className="block truncate text-sm font-semibold">{r.title}</span>
                            <span className="mt-0.5 block truncate text-[0.8125rem] text-[var(--ink-soft)]">{isAction(r) ? r.recipient : r.payload.subject}</span>
                            <span className="mt-1.5 block"><StatusChip status={chipOf(r)} /></span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
          </Panel>

          <Panel>
            {!selected ? (
              <p className="p-8 text-sm text-[var(--ink-soft)]">{waiting ? "Select an item to inspect it." : "Select a decided item to look back at it."}</p>
            ) : (
              <article aria-label={selected.title}>
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
                  <div className="min-w-0">
                    <h2 className="break-words text-lg font-semibold">{selected.title}</h2>
                    <p className="mt-0.5 text-[0.8125rem] text-[var(--ink-soft)]">
                      From <Link href={`/runs/${selected.runId}`} className="underline">{selected.workflowName}</Link> · {new Date(selected.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <StatusChip status={chipOf(selected)} />
                </header>

                <dl className="divide-y divide-[var(--line)] border-b border-[var(--line)]">
                  <Fact term="What you approve">
                    {isAction(selected) ? <>One action on <strong>{selected.recipient}</strong>: “{selected.payload.subject}”.</> : <>One email, word for word as shown below.</>}
                  </Fact>
                  <Fact term="Why it needs you">
                    {selected.payload.uncertain
                      ? "The page did not confirm the action, but a matching draft exists. Nothing was retried."
                      : isAction(selected)
                        ? "This step can change something on the website (save, send, pay or delete), so the run stopped before doing it."
                        : "It goes out under your name, so a person checks the recipient and the words first."}
                  </Fact>
                  {!isAction(selected) && (
                    <>
                      <Fact term="Recipient (exact)"><span className="font-mono">{selected.payload.to ?? selected.recipient}</span></Fact>
                      <Fact term="Attachments">{attachments || "None"}</Fact>
                    </>
                  )}
                  <Fact term="If you approve">
                    {isAction(selected) ? "The run performs this action once, then continues." : "It becomes ready to deliver or send. Approving on its own sends nothing."}
                  </Fact>
                  <Fact term="If you reject">{isAction(selected) ? "The action is not performed and that run or row stops there." : "It is never sent. The row is marked rejected."}</Fact>
                </dl>

                <div className="space-y-4 p-5">
                  {selected.runStatus === "cancelled" && <Notice tone="wait">This run was cancelled, so nothing from it can be approved or sent.</Notice>}
                  {isAction(selected) ? (
                    <Field label="Exactly what will happen">
                      <pre className="whitespace-pre-wrap break-words rounded-lg border border-[var(--line)] bg-[var(--bg-sunken)] p-4 font-mono text-[0.8125rem]">{selected.payload.body}</pre>
                    </Field>
                  ) : (
                    <>
                      <Field label="Subject">
                        <input className={inputCls} value={draft?.subject ?? ""} readOnly={closed} onChange={(e) => setDraft((d) => (d ? { ...d, subject: e.target.value } : d))} />
                      </Field>
                      <Field label="Body">
                        <textarea className={`${inputCls} leading-relaxed`} rows={9} value={draft?.body ?? ""} readOnly={closed} onChange={(e) => setDraft((d) => (d ? { ...d, body: e.target.value } : d))} />
                      </Field>
                    </>
                  )}

                  {edited && <Notice tone="wait">Unsaved edits. Saving removes any earlier approval, so you approve the new words.</Notice>}
                  {selected.status === "approved" && !approvedNow(selected) && <Notice tone="wait">Approval invalidated: the content changed after approval.</Notice>}
                  {message && <Notice tone="ok">{message}</Notice>}
                  {error && <Notice tone="bad">{error}</Notice>}

                  {!closed && (
                    <div className="space-y-3 border-t border-[var(--line)] pt-4">
                      <div className="flex flex-wrap items-center gap-2">
                        {selected.status !== "approved" && (
                          <Btn disabled={busy || edited || selected.status === "rejected"} onClick={() => void decide("approve")}>
                            <Icon name="check" />
                            {isAction(selected) ? "Approve and do it" : "Approve this exact content"}
                          </Btn>
                        )}
                        {!isAction(selected) && <Btn variant="ghost" disabled={busy || !edited} onClick={() => void decide("edit")}>Save edits</Btn>}
                        {!selected.payload.deliveredAt && selected.status !== "rejected" && (
                          <Btn variant="danger" className="sm:ml-auto" disabled={busy} onClick={() => void decide("reject")}>Reject</Btn>
                        )}
                      </div>
                      {!isAction(selected) && approvedNow(selected) && (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--bg-sunken)] p-3">
                          <span className="mr-auto text-sm font-medium">Approved. Next:</span>
                          {!selected.payload.deliveredAt && <Btn disabled={busy || edited} onClick={() => void deliver()}>Deliver (simulation)</Btn>}
                          <Btn variant="ghost" disabled={busy || edited} onClick={sendReal}>Send real email</Btn>
                        </div>
                      )}
                    </div>
                  )}

                  <details className="text-xs text-[var(--ink-soft)]">
                    <summary>Approval record</summary>
                    <p className="mt-1">
                      Content hash <code>{selected.contentHash.slice(0, 12)}…</code>
                      {selected.approvedHash && <> · approved hash <code>{selected.approvedHash.slice(0, 12)}…</code></>}. “Deliver (simulation)” writes only to the local sample mailbox.
                    </p>
                  </details>
                </div>
              </article>
            )}
          </Panel>
        </div>
      )}
    </main>
  );
}

export default function InboxPage() {
  return (
    <Suspense fallback={<main className="pt-10 text-sm text-[var(--ink-soft)]">Loading…</main>}>
      <Inbox />
    </Suspense>
  );
}
