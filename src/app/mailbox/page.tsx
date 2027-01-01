"use client";

import { useEffect, useState } from "react";

interface Msg {
  id: string;
  direction: string;
  to: string;
  subject: string;
  body: string;
  attachments: { id: string; label: string }[];
  simulation: boolean;
  createdAt: string;
  sentAt: string | null;
}

export default function MailboxPage() {
  const [messages, setMessages] = useState<Msg[] | null>(null);
  const [error, setError] = useState("");

  const load = () => {
    fetch("/api/mailbox")
      .then((r) => r.json())
      .then((d) => setMessages(d.messages ?? []))
      .catch((e) => setError(String(e)));
  };

  useEffect(load, []);

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <div className="rounded-md border-2 border-amber-700 bg-amber-50 px-4 py-3">
        <p className="text-xs font-medium tracking-[0.16em] text-amber-900">Simulation mode</p>
        <p className="mt-1 text-sm text-amber-950">
          This mailbox is local and simulated. Messages are rows in a local database. Nothing is delivered to the internet, and no provider
          credentials exist in this application.
        </p>
      </div>

      <h1 className="mt-6 text-2xl font-medium">Simulated mailbox</h1>
      <p className="mt-1 text-sm text-stone-600">Drafts created by Dohoro land here for review before anything is delivered.</p>

      {error && <p className="mt-4 text-sm text-red-700">{error}</p>}
      {!messages && !error && <p className="mt-6 text-sm text-stone-500">Loading…</p>}
      {messages && messages.length === 0 && (
        <div className="mt-6 rounded-md border border-dashed border-stone-300 bg-white p-8 text-center">
          <p className="font-semibold">No messages yet</p>
          <p className="mt-1 text-sm text-stone-600">Teach a workflow, run it against a CSV, and prepared drafts will appear here.</p>
        </div>
      )}

      <ul className="mt-6 space-y-4">
        {messages?.map((m) => (
          <li key={m.id} className="rounded-md border border-stone-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 break-words">
                <p className="text-sm text-stone-500">To: <span className="font-medium text-stone-800">{m.to}</span></p>
                <p className="mt-1 font-semibold">{m.subject}</p>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  m.direction === "sent" ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600"
                }`}
              >
                {m.direction === "sent" ? "delivered (sim)" : "draft"}
              </span>
            </div>
            <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-sm text-stone-700">{m.body}</pre>
            {m.attachments.length > 0 && (
              <p className="mt-3 text-xs text-stone-500">{m.attachments.map((a) => a.label).join(", ")}</p>
            )}
            <p className="mt-3 text-[11px] text-stone-500">
              {new Date(m.createdAt).toLocaleString()} · simulation
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}
