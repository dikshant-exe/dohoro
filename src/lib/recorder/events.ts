import { z } from "zod";

/**
 * Typed contract between the recorder (Chrome extension OR in-app recorder),
 * the ingestion API, and the compiler. The extension never talks to the
 * compiler directly — it only emits these events.
 */

// A page controls these, so none may be unlimited.
const short = z.string().max(2000);

export const targetSchema = z.object({
  tag: short.optional(),
  role: short.optional(),
  name: short.optional(),          // accessible name
  label: short.optional(),         // associated <label> text
  testId: short.optional(),        // data-testid
  type: short.optional(),          // input type
  placeholder: short.optional(),
  href: z.string().max(4000).optional(),
  nameAttr: short.optional(),      // name= attribute (value NEVER captured for sensitive fields)
  css: short.optional(),           // best-effort, weight low
  text: short.optional(),          // element text (trimmed)
});
export type RecordedTarget = z.infer<typeof targetSchema>;

export const recordedEventSchema = z.object({
  seq: z.number().int().min(0),
  ts: short,
  origin: short,     // e.g. http://localhost:3000
  url: z.string().max(4000),
  type: z.enum(["navigate", "click", "fill", "select", "submit", "download", "extract", "note", "press", "upload"]),
  target: targetSchema.optional(),
  /** Present only for non-sensitive fill/select events. */
  value: z.string().max(10_000).optional(),
  /** True when the value was redacted by the recorder before leaving the page. */
  redacted: z.boolean().default(false),
  /** Why it was redacted, so the compiler can request a runtime value. */
  redactionReason: short.optional(),
  /** Accessible snapshot fragment captured alongside the event (untrusted data). */
  evidence: z
    .object({
      pageTitle: short.optional(),
      visibleText: short.optional(),
      urlAfter: short.optional(),
    })
    .optional(),
  /** Extension pairing token id (never the token itself). */
  source: z.enum(["extension", "in-app", "browser"]).default("in-app"),
});

export type RecordedEvent = z.infer<typeof recordedEventSchema>;

const SENSITIVE_NAME =
  /(pass|pwd|secret|token|api[-_ ]?key|otp|one[-_ ]?time|auth|session|cookie|credit|card|cvv|cvc|security[-_ ]?code|(?<![a-z])pin(?![a-z])|ssn|private)/i;

/**
 * Deterministic, page-side redaction. Runs before any value leaves the browser.
 * Passwords, session cookies and authorization headers are never emitted.
 */
export function isSensitiveField(target: {
  type?: string;
  nameAttr?: string;
  label?: string;
  placeholder?: string;
}): { sensitive: boolean; reason?: string } {
  if (target.type === "password") return { sensitive: true, reason: "password field" };
  const hay = [target.nameAttr, target.label, target.placeholder].filter(Boolean).join(" ");
  if (SENSITIVE_NAME.test(hay)) return { sensitive: true, reason: "field name matches sensitive pattern" };
  return { sensitive: false };
}

/** Keys that must never be serialised into events or logs. */
export const FORBIDDEN_EVENT_KEYS = [
  "cookie",
  "cookies",
  "authorization",
  "setCookie",
  "password",
  "sessionStorage",
  "localStorage",
  "headers",
];

/**
 * A very long value or link would make the whole action invalid, and it would vanish from the
 * recording. Keep the action: the value is asked for when the workflow runs.
 */
function dropOversized(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const e = { ...(raw as { value?: unknown; target?: { href?: unknown } }) } as Record<string, unknown> & { value?: unknown; target?: { href?: unknown } };
  if (typeof e.value === "string" && e.value.length > 10_000) {
    delete e.value;
    e.redacted = true;
    e.redactionReason = "too long to record";
  }
  if (typeof e.target?.href === "string" && e.target.href.length > 4000) e.target = { ...e.target, href: undefined };
  return e;
}

export function sanitizeEvent(raw: unknown): RecordedEvent {
  const parsed = recordedEventSchema.safeParse(dropOversized(raw));
  if (!parsed.success) throw new Error(`Invalid recorded event: ${parsed.error.issues[0]?.message}`);
  const ev = parsed.data;
  // Defensive: strip forbidden keys from evidence payloads.
  if (ev.evidence) {
    const e = ev.evidence as Record<string, unknown>;
    for (const k of FORBIDDEN_EVENT_KEYS) delete e[k];
  }
  // Addresses can carry session tokens in their query string.
  ev.url = stripSecretParams(ev.url);
  if (ev.target?.href) ev.target.href = stripSecretParams(ev.target.href);
  // The page decides first, but it is not trusted to: an older or altered recorder may send the value.
  if (ev.type !== "click" && ev.target && isSensitiveField(ev.target).sensitive) {
    ev.redacted = true;
    ev.redactionReason ??= "sensitive field";
  }
  if (ev.redacted) {
    delete (ev as { value?: string }).value;
  }
  return ev;
}

function stripSecretParams(href: string): string {
  try {
    const url = new URL(href);
    for (const key of [...url.searchParams.keys()]) if (/token|key|session|auth|sig|code|pass/i.test(key)) url.searchParams.delete(key);
    if (/token|session|auth/i.test(url.hash)) url.hash = "";
    return url.toString();
  } catch {
    return href;
  }
}

/** Suggested stable locator candidates from a recorded target. */
export function locatorsFor(target: RecordedTarget): { strategy: string; value: string; weight: number; rationale: string }[] {
  const out: { strategy: string; value: string; weight: number; rationale: string }[] = [];
  if (target.testId) out.push({ strategy: "testid", value: target.testId, weight: 95, rationale: "stable test identifier observed" });
  if (target.role && target.name) out.push({ strategy: "role", value: `${target.role}=${target.name}`, weight: 85, rationale: "accessible role and name observed" });
  if (target.label) out.push({ strategy: "label", value: target.label, weight: 75, rationale: "form label observed" });
  if (target.text && target.tag && ["button", "a"].includes(target.tag))
    out.push({ strategy: "text", value: target.text.slice(0, 80), weight: 60, rationale: "visible button/link text" });
  if (target.placeholder) out.push({ strategy: "css", value: `[placeholder="${target.placeholder.replace(/["\\]/g, "\\$&")}"]`, weight: 50, rationale: "placeholder observed" });
  if (target.css) out.push({ strategy: "css", value: target.css, weight: 30, rationale: "structural fallback, may break when the page changes" });
  if (target.href) out.push({ strategy: "url", value: target.href, weight: 70, rationale: "link destination observed" });
  return out;
}
