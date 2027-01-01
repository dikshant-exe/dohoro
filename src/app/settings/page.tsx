"use client";

import { useEffect, useState } from "react";
import { Panel, PanelHead, Btn, Field, inputCls } from "@/components/ui";
import { call } from "@/lib/client";

const PRESETS: Record<string, { host: string; port: number; secure: boolean }> = {
  Gmail: { host: "smtp.gmail.com", port: 465, secure: true },
  Outlook: { host: "smtp-mail.outlook.com", port: 587, secure: false },
  Yahoo: { host: "smtp.mail.yahoo.com", port: 465, secure: true },
};
const EMPTY_SMTP = { host: "", port: 465, secure: true, user: "", password: "", fromName: "", fromAddress: "" };
const EMPTY_AI = { baseUrl: "", model: "", apiKey: "" };

export default function SettingsPage() {
  const [smtp, setSmtp] = useState({ ...EMPTY_SMTP });
  const [ai, setAi] = useState({ ...EMPTY_AI });
  const [saved, setSaved] = useState({ password: false, key: false });
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [version, setVersion] = useState("");
  const [stopList, setStopList] = useState("");
  const [word, setWord] = useState("");
  const [erased, setErased] = useState("");
  const [agents, setAgents] = useState<{ id: string; name: string; scopes: { read: boolean; prepare: boolean; cancel: boolean }; createdAt: string }[]>([]);
  const [newAgent, setNewAgent] = useState({ name: "", read: true, prepare: true, cancel: false });
  const [newKey, setNewKey] = useState<{ name: string; token: string } | null>(null);
  const [lim, setLim] = useState({ emailsPerDay: 100, maxRows: 500 });
  const [mcp, setMcp] = useState({ read: true, prepare: true, cancel: true });
  const [agentLog, setAgentLog] = useState<{ at: string; tool: string; agent?: string; outcome: string; target?: string }[]>([]);
  const [signIns, setSignIns] = useState<string>("none");
  const [storage, setStorage] = useState<{ protected: boolean; reason: string } | null>(null);

  const [damaged, setDamaged] = useState(false);
  const apply = (d: { damaged?: boolean; agents?: typeof agents; limits?: { emailsPerDay: number; maxRows: number }; mcp?: { read: boolean; prepare: boolean; cancel: boolean }; signIns?: string; storage?: { protected: boolean; reason: string }; doNotEmail?: string[]; smtp: (typeof EMPTY_SMTP & { hasPassword: boolean }) | null; ai: (typeof EMPTY_AI & { hasKey: boolean }) | null }) => {
    setDamaged(Boolean(d.damaged));
    setStorage(d.storage ?? null);
    setSignIns(d.signIns ?? "none");
    if (d.mcp) setMcp(d.mcp);
    if (d.limits) setLim(d.limits);
    if (d.agents) setAgents(d.agents);
    setStopList((d.doNotEmail ?? []).join("\n"));
    if (d.smtp) setSmtp(d.smtp);
    if (d.ai) setAi(d.ai);
    setSaved({ password: Boolean(d.smtp?.hasPassword), key: Boolean(d.ai?.hasKey) });
  };

  useEffect(() => {
    call<Parameters<typeof apply>[0]>("/api/settings").then(apply).catch((e) => setError(e.message));
    call<{ recent: typeof agentLog }>("/api/mcp").then((d) => setAgentLog(d.recent)).catch(() => undefined);
    call<{ version: string }>("/api/health").then((d) => setVersion(d.version)).catch(() => undefined);
  }, []);

  const run = async (work: () => Promise<string>) => {
    setError("");
    setNotice("");
    try {
      setNotice(await work());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const save = (body: object) =>
    run(async () => {
      apply(await call("/api/settings", body));
      return "Saved.";
    });

  return (
    <main className="max-w-2xl space-y-6 pt-7">
      {damaged && (
        <div role="alert" className="rounded-md border border-[var(--warn)] p-4 text-sm">
          <p className="font-medium">Your settings file was damaged, so Dohoro started again with empty settings.</p>
          <p className="mt-1 text-[var(--ink-soft)]">
            Your do-not-email list, safety limits, agent permissions and mail and AI details were reset. Sending email stays off until you check them below and confirm. The damaged file was kept next to your data.
          </p>
          <div className="mt-3">
            <Btn onClick={() => save({ action: "ack-damaged" })}>I have checked my settings</Btn>
          </div>
        </div>
      )}
      <div>
        <h1 className="text-[1.75rem] font-semibold leading-tight">Settings</h1>
        {storage && (
          <p role="status" className="mt-1 text-sm text-[var(--ink-soft)]">
            {storage.protected ? "Saved passwords and keys are locked with your operating system's secure store." : storage.reason}
          </p>
        )}
        <p className="mt-1 text-sm text-[var(--ink-soft)]">Passwords and keys are never shown again or exported.</p>
      </div>
      {notice && <p role="status" className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm">{notice}</p>}
      {error && <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}

      <nav aria-label="Settings sections" className="flex flex-wrap gap-2 text-[0.8125rem]">
        {[["email", "Email"], ["ai", "AI"], ["backup", "Backup"], ["limits", "Limits"], ["agents", "Agents"]].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-full border border-[var(--line-strong)] bg-[var(--bg-raised)] px-3 py-1 font-medium hover:bg-[var(--bg-sunken)]">
            {label}
          </a>
        ))}
      </nav>

      <Panel id="email" className="scroll-mt-4">
        <PanelHead title="Email account" note="Gmail and Yahoo need an “app password”, not your normal password. Dohoro signs in with a password only, so accounts that require a “Sign in with Microsoft or Google” window will not work, including some work and school accounts." />
        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ smtp });
          }}
        >
          <div className="flex gap-2">
            {Object.entries(PRESETS).map(([name, p]) => (
              <Btn key={name} variant="ghost" onClick={() => setSmtp({ ...smtp, ...p })}>{name}</Btn>
            ))}
          </div>
          {/(\.outlook\.com|^smtp\.live\.com)$/i.test(smtp.host.trim()) && (
            <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
              Outlook.com, Hotmail and Live addresses will not work: Microsoft requires a sign-in method Dohoro does not have. Use another email account.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Server">
              <input className={inputCls} value={smtp.host} onChange={(e) => setSmtp({ ...smtp, host: e.target.value })} required />
            </Field>
            <Field label="Port">
              <input className={inputCls} type="number" value={smtp.port} onChange={(e) => setSmtp({ ...smtp, port: Number(e.target.value) })} required />
            </Field>
            <Field label="Username">
              <input className={inputCls} autoComplete="off" value={smtp.user} onChange={(e) => setSmtp({ ...smtp, user: e.target.value })} />
            </Field>
            <Field label="Password" hint={saved.password ? "Saved. Leave blank to keep it." : undefined}>
              <input className={inputCls} type="password" autoComplete="new-password" value={smtp.password} onChange={(e) => setSmtp({ ...smtp, password: e.target.value })} />
            </Field>
            <Field label="Your name">
              <input className={inputCls} value={smtp.fromName} onChange={(e) => setSmtp({ ...smtp, fromName: e.target.value })} />
            </Field>
            <Field label="Your email address">
              <input className={inputCls} type="email" value={smtp.fromAddress} onChange={(e) => setSmtp({ ...smtp, fromAddress: e.target.value })} required />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={smtp.secure} onChange={(e) => setSmtp({ ...smtp, secure: e.target.checked })} />
            Encrypted from the start (port 465). Other ports switch to encryption after connecting.
          </label>
          <div className="flex flex-wrap gap-2">
            <Btn type="submit">Save email account</Btn>
            <Btn variant="ghost" onClick={() => void run(async () => (await call("/api/settings", { action: "test-email" }), "Signed in. No email was sent."))}>
              Test sign-in
            </Btn>
            <Btn variant="ghost" onClick={() => void run(async () => (await call("/api/settings", { action: "send-test" }), "Test email sent to yourself. Check your inbox."))}>
              Email myself a test
            </Btn>
            <Btn variant="quiet" onClick={() => void save({ smtp: null }).then(() => (setSmtp({ ...EMPTY_SMTP })))}>Remove</Btn>
          </div>
        </form>
      </Panel>

      <Panel id="ai" className="scroll-mt-4">
        <PanelHead title="AI suggestions (optional)" note="Your own account with any OpenAI-compatible service, or a local one such as Ollama. It only ever sees step names, column names and the sentence you type." />
        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ ai });
          }}
        >
          <Field label="API address" hint="For example https://api.openai.com/v1 or http://127.0.0.1:11434/v1">
            <input className={inputCls} value={ai.baseUrl} onChange={(e) => setAi({ ...ai, baseUrl: e.target.value })} required />
          </Field>
          <Field label="Model">
            <input className={inputCls} value={ai.model} onChange={(e) => setAi({ ...ai, model: e.target.value })} required />
          </Field>
          <Field label="API key" hint={saved.key ? "Saved. Leave blank to keep it." : "Leave blank for a local service."}>
            <input className={inputCls} type="password" autoComplete="new-password" value={ai.apiKey} onChange={(e) => setAi({ ...ai, apiKey: e.target.value })} />
          </Field>
          <div className="flex gap-2">
            <Btn type="submit">Save AI service</Btn>
            <Btn variant="quiet" onClick={() => void save({ ai: null }).then(() => setAi({ ...EMPTY_AI }))}>Remove</Btn>
          </div>
        </form>
      </Panel>

      <Panel id="backup" className="scroll-mt-4">
        <PanelHead title="Back up and restore" note="A backup holds your workflows, history, emails and uploaded files. It does not hold passwords, keys or website sign-ins; add those again on a new computer." />
        <div className="space-y-3 p-5">
          <Btn
            onClick={() =>
              void run(async () => {
                const res = await fetch("/api/backup");
                if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The backup failed.");
                const url = URL.createObjectURL(await res.blob());
                const a = document.createElement("a");
                a.href = url;
                a.download = `dohoro-backup-${new Date().toISOString().slice(0, 10)}.dohoro-backup`;
                a.click();
                URL.revokeObjectURL(url);
                return "Backup downloaded. Keep it somewhere safe.";
              })
            }
          >
            Download a backup
          </Btn>
          <div>
            <label className="text-sm">
              Restore from a backup file
              <input
                className={inputCls}
                type="file"
                accept=".dohoro-backup"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  if (!window.confirm("Replace everything in Dohoro with this backup when it next starts? Your current data is kept as a copy in the data folder."))
                    return;
                  void run(async () => {
                    const res = await fetch("/api/backup", { method: "POST", body: file });
                    const d = (await res.json().catch(() => ({}))) as { error?: string; workflows?: number; files?: number };
                    if (!res.ok) throw new Error(d.error ?? "That backup could not be used.");
                    return `Backup checked: ${d.workflows} ${d.workflows === 1 ? "workflow" : "workflows"} and ${d.files} ${d.files === 1 ? "file" : "files"}. Quit and reopen Dohoro to finish restoring.`;
                  });
                }}
              />
            </label>
          </div>
        </div>
      </Panel>

      <Panel id="limits" className="scroll-mt-4">
        <PanelHead title="Safety limits" note="Mail providers block accounts that send too much, and a mistake in a big file is expensive. Dohoro stops at these numbers." />
        <form
          className="grid gap-3 p-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => (await call("/api/settings", { action: "limits", limits: lim }), "Limits saved."));
          }}
        >
          <label className="text-sm">
            Emails per day
            <input className={inputCls} type="number" min={1} max={2000} value={lim.emailsPerDay} onChange={(e) => setLim({ ...lim, emailsPerDay: Number(e.target.value) })} />
          </label>
          <label className="text-sm">
            Rows in one file run
            <input className={inputCls} type="number" min={1} max={5000} value={lim.maxRows} onChange={(e) => setLim({ ...lim, maxRows: Number(e.target.value) })} />
          </label>
          <div className="sm:col-span-2">
            <Btn type="submit">Save limits</Btn>
          </div>
        </form>
      </Panel>

      <Panel id="agents" className="scroll-mt-4">
        <PanelHead title="Connected agents (MCP)" note="Other AI tools that connect to Dohoro with your access token. They can never send email or approve anything, whatever you allow here." />
        <div className="space-y-3 p-5">
          {(
            [
              ["read", "See workflows, runs and results"],
              ["prepare", "Prepare runs (they still wait for you to start and review them)"],
              ["cancel", "Cancel runs"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={mcp[key]}
                onChange={(e) => {
                  const next = { ...mcp, [key]: e.target.checked };
                  setMcp(next);
                  void run(async () => (await call("/api/settings", { action: "mcp", mcp: next }), "Saved."));
                }}
              />
              {label}
            </label>
          ))}
          <h3 className="pt-2 text-sm font-medium">Agent keys</h3>
          <p className="text-sm text-[var(--ink-soft)]">Give each outside tool its own key. A key works only for these agent tools, never for the rest of Dohoro, and you can remove it at any time. The permissions above apply to every agent as well.</p>
          {newKey && (
            <div role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
              <p className="font-medium">Key for {newKey.name}. Copy it now: it is shown only once.</p>
              <code className="mt-1 block break-all text-xs">{newKey.token}</code>
              <p className="mt-1 text-xs text-[var(--ink-soft)]">Send it as <code>Authorization: Bearer …</code> to <code>{typeof window === "undefined" ? "" : window.location.origin}/api/mcp</code>.</p>
              <Btn variant="quiet" onClick={() => setNewKey(null)}>I have copied it</Btn>
            </div>
          )}
          <ul className="space-y-1 text-sm">
            {agents.length === 0 && <li className="text-[var(--ink-soft)]">No agent keys yet.</li>}
            {agents.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 rounded border border-[var(--line)] bg-white px-3 py-2">
                <span>
                  {a.name} <span className="text-xs text-[var(--ink-soft)]">· {[a.scopes.read && "see", a.scopes.prepare && "prepare", a.scopes.cancel && "cancel"].filter(Boolean).join(", ") || "nothing"}</span>
                </span>
                <button
                  type="button"
                  className="text-xs underline"
                  aria-label={`Remove key for ${a.name}`}
                  onClick={() => void run(async () => { await call("/api/settings", { action: "agent-revoke", id: a.id }); setAgents(agents.filter((x) => x.id !== a.id)); return "Key removed."; })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <form
            className="flex flex-wrap items-center gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const r = await call<{ agent: (typeof agents)[number]; token: string }>("/api/settings", { action: "agent-create", name: newAgent.name, scopes: { read: newAgent.read, prepare: newAgent.prepare, cancel: newAgent.cancel } });
                setAgents([...agents, r.agent]);
                setNewKey({ name: r.agent.name, token: r.token });
                setNewAgent({ ...newAgent, name: "" });
                return "Key created.";
              });
            }}
          >
            <input className={`${inputCls} !w-56`} aria-label="Agent name" placeholder="Name, e.g. My assistant" value={newAgent.name} onChange={(e) => setNewAgent({ ...newAgent, name: e.target.value })} />
            {(["read", "prepare", "cancel"] as const).map((k) => (
              <label key={k} className="flex items-center gap-1 text-xs">
                <input type="checkbox" checked={newAgent[k]} onChange={(e) => setNewAgent({ ...newAgent, [k]: e.target.checked })} />
                {k === "read" ? "see" : k}
              </label>
            ))}
            <Btn type="submit" disabled={!newAgent.name.trim()}>Create key</Btn>
          </form>
          <h3 className="pt-2 text-sm font-medium">Recent activity</h3>
          {agentLog.length === 0 ? (
            <p className="text-sm text-[var(--ink-soft)]">No agent has called Dohoro yet.</p>
          ) : (
            <ul className="space-y-1 text-sm text-[var(--ink-soft)]">
              {agentLog.slice(0, 8).map((e, i) => (
                <li key={i}>
                  {new Date(e.at).toLocaleString()} · {e.agent ? `${e.agent} · ` : ""}{e.tool}
                  {e.target ? ` · ${e.target}` : ""} · {e.outcome === "ok" ? "done" : e.outcome === "denied" ? "refused (turned off)" : "failed"}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>

      <Panel>
        <PanelHead title="Do not email" note="People who asked you to stop. One address per line. Dohoro will not send to them." />
        <div className="space-y-3 p-5">
          <textarea className={inputCls} rows={4} aria-label="Addresses not to email" value={stopList} onChange={(e) => setStopList(e.target.value)} />
          <Btn onClick={() => void save({ doNotEmail: stopList })}>Save list</Btn>
        </div>
      </Panel>

      <Panel>
        <PanelHead title="Erase my data" note="Removes workflows, history, files, emails, sign-ins and settings from this computer. It cannot be undone." />
        <div className="space-y-3 p-5">
          <input className={inputCls} aria-label="Type ERASE to confirm" placeholder="Type ERASE to confirm" value={word} onChange={(e) => setWord(e.target.value)} />
          <Btn
            disabled={word !== "ERASE"}
            onClick={() =>
              void call("/api/erase", { confirm: word })
                .then(() => window.location.reload())
                .catch((e) => setErased((e as Error).message))
            }
          >
            Erase everything
          </Btn>
          {erased && <p role="alert" className="text-sm text-red-800">{erased}</p>}
        </div>
      </Panel>

      <Panel>
        <PanelHead title="Website sign-ins" note="The Dohoro browser stays signed in to sites so workflows can run." />
        <p className="px-5 pt-4 text-sm text-[var(--ink-soft)]">
          {signIns === "none"
            ? "No website sign-ins are saved."
            : storage?.protected
              ? signIns === "encrypted"
                ? "Saved sign-ins are encrypted on disk while the browser is closed."
                : "The browser is open or stopped unexpectedly, so sign-ins are readable on disk until it closes. They are locked again when it closes or Dohoro restarts."
              : "Saved sign-ins are stored as ordinary browser files, not encrypted, because no secure store is available here. Anyone who can read this computer's files could read them."}
        </p>
        <div className="p-5">
          <Btn
            variant="danger"
            onClick={() => {
              if (window.confirm("Sign out of every website in the Dohoro browser?"))
                void run(async () => (await call("/api/browser", { action: "forget" }), "Signed out of all websites."));
            }}
          >
            Sign out of all websites
          </Btn>
        </div>
      </Panel>

      <p className="text-xs text-[var(--ink-soft)]">
        Dohoro {version} ·{" "}
        <a className="underline" href="https://github.com/dikshant-exe/dohoro/releases/latest" target="_blank" rel="noreferrer">
          Check for a newer version
        </a>
      </p>
    </main>
  );
}
