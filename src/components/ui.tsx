import type { ReactNode } from "react";
import Icon, { type IconName } from "@/components/Icon";

const TONES = {
  ok: { bg: "bg-emerald-50 ring-emerald-200", fg: "text-emerald-900", dot: "bg-emerald-600" },
  wait: { bg: "bg-amber-50 ring-amber-200", fg: "text-amber-900", dot: "bg-amber-600" },
  bad: { bg: "bg-red-50 ring-red-200", fg: "text-red-800", dot: "bg-red-600" },
  warn: { bg: "bg-orange-50 ring-orange-200", fg: "text-orange-900", dot: "bg-orange-600" },
  busy: { bg: "bg-indigo-50 ring-indigo-200", fg: "text-indigo-900", dot: "bg-indigo-600" },
  idle: { bg: "bg-stone-100 ring-stone-200", fg: "text-stone-700", dot: "bg-stone-500" },
} as const;

const STATUS: Record<string, [keyof typeof TONES, string]> = {
  completed: ["ok", "Completed"],
  recording: ["bad", "Recording"],
  paused: ["wait", "Paused"],
  "awaiting-review": ["wait", "Awaiting review"],
  running: ["busy", "Running"],
  queued: ["idle", "Queued"],
  pending: ["idle", "Pending"],
  failed: ["bad", "Failed"],
  blocked: ["bad", "Blocked"],
  "needs-attention": ["bad", "Needs attention"],
  "preflight-blocked": ["bad", "Preflight blocked"],
  uncertain: ["warn", "Uncertain"],
  interrupted: ["warn", "Interrupted"],
  skipped: ["idle", "Skipped"],
  cancelled: ["idle", "Cancelled"],
  approved: ["ok", "Approved"],
  rejected: ["bad", "Rejected"],
  invalidated: ["warn", "Approval invalidated"],
  sent: ["ok", "Delivered (sim)"],
  "email-sent": ["ok", "Sent"],
  sending: ["busy", "Sending"],
  draft: ["idle", "Draft"],
  stopped: ["idle", "Stopped"],
};

export const statusLabel = (status: string) => STATUS[status]?.[1] ?? status;

export function StatusChip({ status, pulse = false }: { status: string; pulse?: boolean }) {
  const [tone, label] = STATUS[status] ?? ["idle", status];
  const t = TONES[tone];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${t.bg} ${t.fg}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${t.dot} ${pulse || status === "running" || status === "recording" ? "rec-dot" : ""}`} />
      {label}
    </span>
  );
}

export function PageHeader({ title, lead, actions, children }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[1.75rem] font-semibold leading-tight">{title}</h1>
        {lead && <p className="mt-1.5 max-w-2xl text-[0.9375rem] leading-relaxed text-[var(--ink-soft)]">{lead}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Panel({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`rounded-xl border border-[var(--line)] bg-[var(--bg-raised)] shadow-[0_1px_2px_rgb(29_28_26/0.04)] ${className}`}>
      {children}
    </section>
  );
}

export function PanelHead({ title, note, right }: { title: string; note?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-[var(--line)] px-5 py-3.5">
      <div className="min-w-0">
        <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
        {note && <p className="mt-0.5 text-[0.8125rem] leading-snug text-[var(--ink-soft)]">{note}</p>}
      </div>
      {right}
    </div>
  );
}

const NOTICE = {
  ok: "border-emerald-300 bg-emerald-50 text-emerald-950",
  wait: "border-amber-300 bg-amber-50 text-amber-950",
  bad: "border-red-300 bg-red-50 text-red-900",
  info: "border-indigo-200 bg-[var(--accent-soft)] text-[var(--ink)]",
} as const;

/** A message about what happened or what to do. Errors are announced at once, the rest politely. */
export function Notice({ tone, children, className = "" }: { tone: keyof typeof NOTICE; children: ReactNode; className?: string }) {
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={`rounded-lg border px-4 py-3 text-sm ${NOTICE[tone]} ${className}`}>
      {children}
    </div>
  );
}

export function Btn({
  children,
  onClick,
  href,
  variant = "primary",
  disabled = false,
  type = "button",
  title,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  variant?: "primary" | "ghost" | "danger" | "quiet";
  disabled?: boolean;
  type?: "button" | "submit";
  title?: string;
  className?: string;
}) {
  const base =
    `inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${className}`;
  const styles = {
    primary: "bg-[var(--accent)] text-white enabled:hover:bg-[var(--accent-strong)] [a&]:hover:bg-[var(--accent-strong)]",
    ghost: "border border-[var(--line-strong)] bg-[var(--bg-raised)] text-[var(--ink)] enabled:hover:bg-[var(--bg-sunken)] [a&]:hover:bg-[var(--bg-sunken)]",
    danger: "border border-red-300 bg-red-50 text-red-800 enabled:hover:bg-red-100",
    quiet: "text-[var(--ink-soft)] enabled:hover:bg-[var(--bg-sunken)] enabled:hover:text-[var(--ink)] [a&]:hover:bg-[var(--bg-sunken)]",
  }[variant];
  if (href) {
    return (
      <a href={href} className={`${base} ${styles}`} title={title}>
        {children}
      </a>
    );
  }
  return (
    <button type={type} onClick={onClick} disabled={disabled} title={title} className={`${base} ${styles}`}>
      {children}
    </button>
  );
}

export function Empty({ title, body, action, icon = "inbox" }: { title: string; body: string; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="px-6 py-10 text-center">
      <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[var(--bg-sunken)] text-[var(--ink-soft)]">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <p className="mt-3 font-semibold">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--ink-soft)]">{body}</p>
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[0.8125rem] font-medium">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-xs text-[var(--ink-soft)]">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full rounded-lg border border-[var(--line-strong)] bg-white px-3 py-2 text-sm text-[var(--ink)] placeholder:text-stone-500 outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-indigo-200 read-only:bg-[var(--bg-sunken)]";
