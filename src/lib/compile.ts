import { recordedEventSchema, type RecordedEvent, locatorsFor } from "@/lib/recorder/events";
import { validateSpec, type WorkflowSpec, type WorkflowStep, type WorkflowInput } from "@/lib/workflow/schema";
import { z } from "zod";
import { ATTACHMENT_INDEX } from "@/lib/portal/data";

/**
 * Deterministic workflow compiler.
 *
 * Rules only. No model output is executed. Every step corresponds to an
 * observed event — this compiler never invents an action that was not
 * demonstrated or explicitly added by the user afterwards.
 */

const labelOf = (e: RecordedEvent) =>
  e.target?.label || e.target?.name || e.target?.text || e.target?.placeholder || e.target?.nameAttr || "";

function cssFor(e: RecordedEvent): string | undefined {
  const t = e.target;
  if (!t?.tag) return undefined;
  const parts = [t.tag];
  if (t.nameAttr) parts.push(`[name="${t.nameAttr}"]`);
  if (t.type) parts.push(`[type="${t.type}"]`);
  if (t.testId) parts.push(`[data-testid="${t.testId}"]`);
  return parts.join("");
}

interface InferredInput {
  id: string;
  label: string;
  type: WorkflowInput["type"];
  example?: string;
  runtimeSupplied?: boolean;
  help?: string;
}

/** Deterministic parameter inference from a single observed fill/select. */
export function inferInput(e: RecordedEvent): InferredInput {
  const label = labelOf(e);
  const hay = `${label} ${e.target?.nameAttr ?? ""} ${e.target?.placeholder ?? ""}`.toLowerCase();
  const value = e.value ?? "";

  if (e.type === "upload") {
    return { id: "file", label: label || "File", type: "string", example: value, help: "A file name from your Dohoro Files folder (see the Email page)." };
  }
  // Only the sample portal has a list of attachment identifiers. On any other site such a
  // dropdown ("Document type") is an ordinary choice, and checking it against that list would block every row.
  if (e.type === "select" && /attach|invoice|file|document/i.test(hay) && ATTACHMENT_INDEX.some((a) => [a.id, a.file].some((x) => x.toLowerCase() === value.toLowerCase()))) {
    return {
      id: "attachment",
      label: label || "Attachment",
      type: "file-id",
      example: value,
      help: "Observed as a file picker. Values are explicit attachment identifiers; a row is blocked if its identifier does not match exactly one file.",
    };
  }
  if (e.target?.type === "email" || /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(value)) {
    return {
      id: "recipient",
      label: label || "Recipient",
      type: "email",
      example: value,
      help: "Observed as an email address. Must match one recipient per row.",
    };
  }
  if (hay.includes("subject")) {
    return { id: "subject", label: label || "Subject", type: "string", example: value };
  }
  if (e.target?.tag === "textarea" || hay.includes("message") || hay.includes("body")) {
    return { id: "message", label: label || "Message", type: "text", example: value };
  }
  if (e.type === "select") {
    return { id: (e.target?.nameAttr || "option").toLowerCase().replace(/[^a-z0-9]+/g, "_"), label: label || "Selection", type: "string", example: value };
  }
  return {
    id: (label || e.target?.nameAttr || "value").toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 32) || "value",
    label: label || "Value",
    type: "string",
    example: value,
  };
}

const CHANGES =
  /\b(send|submit|save|pay|buy|order|delete|remove|publish|post|reply|comment|confirm|approve|accept|reject|decline|transfer|withdraw|deposit|donate|refund|book|apply|create|add|update|share|invite|follow|like|vote|report|block|register|sign ?up|join|leave|subscribe|unsubscribe|enrol+|checkout|check out|place|finish|complete|upload|archive|move|assign)\b/;
const HARMLESS = /\b(search|find|filter|sort|log ?in|sign ?in|next|back|previous|close|menu|show|hide|view|open|expand|collapse|more|details|tab)\b/;

/**
 * Does this action change something on a real site? Then a person approves it first.
 * A button we don't recognise counts as a change: better to ask once too often.
 */
export function needsApproval(e: RecordedEvent): boolean {
  const t = e.target;
  const text = `${t?.text ?? ""} ${t?.name ?? ""} ${t?.label ?? ""}`.toLowerCase();
  if (e.type === "press") return !/search|find|filter|log ?in|sign ?in/.test(`${text} ${t?.type} ${t?.placeholder}`.toLowerCase());
  if (CHANGES.test(text)) return true;
  const button = t?.tag === "button" || t?.role === "button" || t?.type === "submit" || t?.type === "button" || t?.type === "image";
  return button && !HARMLESS.test(text);
}

const isRealSite = (e: RecordedEvent) => !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(e.url);

function isDraftTrigger(e: RecordedEvent): boolean {
  const text = `${e.target?.text ?? ""} ${e.target?.name ?? ""}`.toLowerCase();
  // Only the sample portal has a mailbox to check, so only there is a click a "draft".
  return !isRealSite(e) && (/\bdraft\b/.test(text) || e.target?.testId === "create-draft");
}

export interface CompileResult {
  spec: WorkflowSpec;
  notes: string[];
  warnings: string[];
}

export function compileRecording(opts: {
  recordingId: string;
  events: unknown[];
  startUrl?: string;
  origin?: string;
  name?: string;
}): CompileResult | { error: string } {
  const events: RecordedEvent[] = [];
  for (const raw of opts.events) {
    const parsed = recordedEventSchema.safeParse(raw);
    if (!parsed.success) return { error: `Recording contains an invalid event: ${parsed.error.issues[0]?.message}` };
    events.push(parsed.data);
  }
  // Pausing mid-typing emits several fills for one field: keep the final value.
  for (let i = events.length - 2; i >= 0; i--) {
    const a = events[i]!, b = events[i + 1]!;
    if (a.type === "fill" && b.type === "fill" && a.url === b.url && JSON.stringify(fieldKey(a)) === JSON.stringify(fieldKey(b))) {
      events.splice(i, 1);
    }
  }
  if (!events.length) return { error: "The recording has no captured actions. Record at least one interaction before compiling." };

  const notes: string[] = [];
  const warnings: string[] = [];
  const steps: WorkflowStep[] = [];
  const inputs: WorkflowInput[] = [];
  const inputIds = new Set<string>();
  const origins = new Set<string>();

  // Two different fields must not share one parameter.
  const owners = new Map<string, string>();
  const uniqueInput = (e: RecordedEvent) => {
    const base = inferInput(e);
    const key = JSON.stringify(fieldKey(e));
    let id = base.id;
    for (let n = 2; owners.has(id) && owners.get(id) !== key; n++) id = `${base.id}_${n}`;
    owners.set(id, key);
    return { ...base, id };
  };

  const pushInput = (i: InferredInput) => {
    if (inputIds.has(i.id)) return;
    inputIds.add(i.id);
    inputs.push({
      id: i.id,
      label: i.label,
      type: i.type,
      required: true,
      example: i.example,
      runtimeSupplied: i.runtimeSupplied ?? false,
      help: i.help,
    });
  };

  const addStep = (s: WorkflowStep) => steps.push(s);

  /** Values the user later typed or picked, keyed by the input they became. */
  const observed = events
    .filter((e) => (e.type === "fill" || e.type === "select") && !e.redacted && (e.value ?? "").length >= 4)
    .map((e) => ({ input: inferInput(e), value: e.value! }))
    // Only identifiers pick a record. Free text such as a subject line does not.
    .filter((o) => o.input.type === "email" || o.input.type === "file-id");

  let seq = 0;
  const nextId = () => `s${String(++seq).padStart(2, "0")}`;

  for (const e of events) {
    origins.add(new URL(e.url).origin);
    const locs = e.target ? locatorsFor(e.target).map((l) => ({
      strategy: l.strategy as "role" | "testid" | "label" | "css" | "text" | "url",
      value: l.value,
      weight: l.weight,
      rationale: l.rationale,
    })) : [];

    if (e.type === "navigate") {
      addStep({
        id: nextId(), kind: "navigate", label: `Open ${new URL(e.url).pathname || "/"}`,
        locators: [{ strategy: "url", value: e.url, weight: 95, rationale: "navigation observed" }],
        bindings: [], timeoutMs: 15000,
        retries: { max: 1, backoffMs: 300, classify: "read" },
        expected: { kind: "url-contains", value: new URL(e.url).pathname },
        sideEffect: "read", evidence: { origin: e.origin, url: e.url, observedAt: e.ts },
        recovery: "fail", excluded: false, approval: false,
      });
      continue;
    }

    // On real sites a link is clicked as you clicked it, not rebuilt from its address.
    const real = isRealSite(e);
    if (e.type === "click" || e.type === "press") {
      if ((real || e.type === "press") && needsApproval(e) && !isDraftTrigger(e)) {
        addStep({
          id: nextId(), kind: e.type, label: e.type === "press" ? `Press Enter in ${labelOf(e) || "field"}` : `Click ${(labelOf(e) || "button").slice(0, 60)}`,
          locators: locs, bindings: [], timeoutMs: 15000,
          retries: { max: 0, backoffMs: 0, classify: "external-write" },
          expected: { kind: "none", value: "" }, sideEffect: "external-write",
          evidence: { origin: e.origin, url: e.url, observedAt: e.ts, accessibleName: labelOf(e) },
          recovery: "pause-for-repair", excluded: false, approval: true,
        });
        continue;
      }
      if (e.type === "press" || (real && !isDraftTrigger(e))) {
        addStep({
          id: nextId(), kind: e.type, label: e.type === "press" ? `Press Enter in ${labelOf(e) || "field"}` : `Click ${(labelOf(e) || "control").slice(0, 60)}`,
          locators: locs.filter((l) => l.strategy !== "url"), bindings: [], timeoutMs: 15000,
          retries: { max: 1, backoffMs: 300, classify: "read" },
          expected: { kind: "none", value: "" }, sideEffect: "read",
          evidence: { origin: e.origin, url: e.url, observedAt: e.ts, accessibleName: labelOf(e) },
          recovery: "pause-for-repair", excluded: false, approval: false,
        });
        continue;
      }
    }

    const dynamic = e.type === "click" && e.target?.href ? recordLink(e, observed) : null;
    if (dynamic) {
      pushInput(dynamic.input);
      addStep({
        id: nextId(), kind: "click", label: `Open the record for {{${dynamic.input.id}}}`,
        locators: [dynamic.locator],
        bindings: [{ value: `{{${dynamic.input.id}}}`, input: dynamic.input.id, transform: "none" }],
        timeoutMs: 15000,
        retries: { max: 1, backoffMs: 300, classify: "read" },
        expected: { kind: "none", value: "" },
        sideEffect: "read",
        evidence: { origin: e.origin, url: e.url, observedAt: e.ts, observedValue: dynamic.input.example, accessibleName: labelOf(e) },
        ambiguity: {
          reason: `Inferred: the link you opened matched the value you entered for "${dynamic.input.label}", so each run follows its own value. Confirm this is how the record should be chosen.`,
          options: ["Follow the link matching this input"],
          resolved: false,
        },
        recovery: "pause-for-repair", excluded: false, approval: false,
      });
      continue;
    }

    if (e.type === "click" && (e.target?.tag === "a" || e.target?.href)) {
      const href = e.target?.href ?? "";
      addStep({
        id: nextId(), kind: "navigate", label: `Open ${(labelOf(e) || href).slice(0, 60)}`,
        locators: locs.length ? locs : [{ strategy: "url", value: href, weight: 70, rationale: "link href observed" }],
        bindings: [], timeoutMs: 15000,
        retries: { max: 1, backoffMs: 300, classify: "read" },
        expected: { kind: "url-contains", value: safePath(href) },
        sideEffect: "read", evidence: { origin: e.origin, url: e.url, observedAt: e.ts, accessibleName: e.target?.name },
        recovery: "fail", excluded: false, approval: false,
      });
      continue;
    }

    if (e.type === "upload") {
      const inf = uniqueInput(e);
      pushInput(inf);
      addStep({
        id: nextId(), kind: "upload", label: `Attach a file to ${inf.label}`,
        locators: locs, bindings: [{ value: `{{${inf.id}}}`, input: inf.id, transform: "none" }],
        timeoutMs: 15000, retries: { max: 1, backoffMs: 200, classify: "read" },
        expected: { kind: "none", value: "" }, sideEffect: "read",
        evidence: { origin: e.origin, url: e.url, observedAt: e.ts, observedValue: e.value ?? "", accessibleName: labelOf(e) },
        recovery: "pause-for-repair", excluded: false, approval: false,
      });
      continue;
    }

    if (e.type === "fill") {
      const inf = uniqueInput(e);
      pushInput(inf);
      if (e.redacted) {
        warnings.push(`Step "${labelOf(e)}" is a sensitive field: its value was never captured. Supply it at run time.`);
        inputs.forEach((i) => { if (i.id === inf.id) i.runtimeSupplied = true; });
      }
      addStep({
        id: nextId(), kind: "fill", label: `Type into ${inf.label}`,
        locators: locs,
        bindings: [{ value: `{{${inf.id}}}`, input: inf.id, transform: "none" }],
        timeoutMs: 10000,
        retries: { max: 1, backoffMs: 200, classify: "read" },
        expected: { kind: "none", value: "" },
        sideEffect: "read",
        evidence: { origin: e.origin, url: e.url, observedAt: e.ts, observedValue: e.redacted ? "[redacted]" : (e.value ?? ""), accessibleName: labelOf(e) },
        recovery: "pause-for-repair", excluded: false, approval: false,
      });
      continue;
    }

    if (e.type === "select") {
      const inf = uniqueInput(e);
      pushInput(inf);
      addStep({
        id: nextId(), kind: "select", label: `Choose ${inf.label}`,
        locators: locs,
        bindings: [{ value: `{{${inf.id}}}`, input: inf.id, transform: "none" }],
        timeoutMs: 10000,
        retries: { max: 1, backoffMs: 200, classify: "read" },
        expected: { kind: "value", value: e.value ?? "" },
        sideEffect: "read",
        evidence: { origin: e.origin, url: e.url, observedAt: e.ts, observedValue: e.value ?? "", accessibleName: labelOf(e) },
        recovery: "pause-for-repair", excluded: false, approval: false,
      });
      continue;
    }

    if (e.type === "click" && isDraftTrigger(e)) {
      // Observed a control the portal documents as "create a local draft".
      addStep({
        id: nextId(), kind: "draft", label: `Create draft — ${labelOf(e) || "button"}`,
        locators: locs,
        bindings: [],
        timeoutMs: 15000,
        retries: { max: 0, backoffMs: 0, classify: "external-write" },
        expected: { kind: "visible-text", value: "Draft saved" },
        sideEffect: "external-write",
        evidence: { origin: e.origin, url: e.url, observedAt: e.ts, accessibleName: labelOf(e), note: "Portal control marked data-action=create-draft; effect is a local simulated mailbox write." },
        recovery: "pause-for-repair", excluded: false, approval: false,
      });
      continue;
    }

    if (e.type === "click") {
      addStep({
        id: nextId(), kind: "click", label: `Click ${labelOf(e) || "control"}`,
        locators: locs,
        bindings: [],
        timeoutMs: 10000,
        retries: { max: 1, backoffMs: 250, classify: "read" },
        expected: { kind: "none", value: "" },
        sideEffect: "read",
        evidence: { origin: e.origin, url: e.url, observedAt: e.ts, accessibleName: labelOf(e) },
        recovery: "pause-for-repair", excluded: false, approval: false,
      });
      continue;
    }

    if (e.type === "submit") {
      warnings.push(`Observed a form submission at ${e.url}; compiled as a click on the submitting control.`);
      continue;
    }

    if (e.type === "extract" || e.type === "download" || e.type === "note") {
      notes.push(`Ignored ${e.type} event at ${e.url} (no supported action compiled).`);
    }
  }

  // Deterministic post-conditions for the local mailbox demonstration.
  const hasDraft = steps.some((s) => s.kind === "draft");
  if (hasDraft) {
    steps.push({
      id: nextId(), kind: "review", label: "Request review of the prepared draft",
      locators: [], bindings: [], timeoutMs: 1000,
      retries: { max: 0, backoffMs: 0, classify: "local" },
      expected: { kind: "none", value: "" },
      sideEffect: "local-write",
      evidence: { note: "Added because the workflow review policy requires human approval before any message leaves the app." },
      recovery: "fail", excluded: false, approval: false,
    });
  }

  if (steps.filter((s) => s.kind !== "review").length < 2) {
    warnings.push("Only one action was recorded. A useful workflow usually records navigation plus the interaction.");
  }

  const draftStep = steps.find((s) => s.kind === "draft");
  if (draftStep) {
    draftStep.ambiguity = {
      reason: "The recorded button label mentions drafting. Confirm it does not send immediately.",
      options: ["Create draft only (default)", "Would also send if the label changes"],
      resolved: true,
    };
  }

  const spec: WorkflowSpec = {
    schemaVersion: 1,
    id: `wf_${opts.recordingId.slice(0, 8)}`,
    version: 1,
    name: opts.name ?? suggestName(events),
    description: describe(events),
    allowedOrigins: [...origins],
    capabilities: hasDraft ? ["navigate", "read-page", "local-write", "download", "review-gate"] : ["navigate", "read-page"],
    inputs,
    steps,
    preconditions: [
      { kind: "origin-allowlist", detail: `Runner may only open: ${[...origins].join(", ")}` },
      { kind: "session-free", detail: "Passwords and cookies are never recorded. Real sites use the sign-in saved in the Dohoro browser." },
    ],
    postconditions: hasDraft
      ? [
          { kind: "output-present", detail: "Every completed item has a stored draft record." },
          { kind: "no-external-send", detail: "Nothing is sent; the simulated mailbox only holds drafts until approved." },
        ]
      : [{ kind: "output-present", detail: "Step outputs are stored for each completed item." }],
    review: {
      required: true,
      kinds: hasDraft ? ["message-draft", "file"] : ["file"],
      note: "Approval binds to the exact recipient, subject, body and attachments reviewed. Editing invalidates it.",
    },
    outputs: hasDraft
      ? [
          { id: "draft", kind: "message-draft", label: "Prepared draft" },
          { id: "attachment", kind: "file", label: "Invoice attachment" },
        ]
      : [{ id: "result", kind: "text", label: "Step outputs" }],
    provenance: {
      recordingId: opts.recordingId,
      compiledAt: new Date().toISOString(),
      llmAssisted: false,
      notes,
    },
  };

  const validated = validateSpec(spec);
  if (!validated.ok) return { error: `Compiled workflow failed validation: ${validated.errors.join("; ")}` };
  return { spec: validated.spec, notes, warnings };
}

function fieldKey(e: RecordedEvent) {
  return [e.target?.tag, e.target?.nameAttr, e.target?.label];
}

/** Quote a value for use inside a double-quoted CSS string. */
const cssString = (v: string) => v.replace(/["\\]/g, "\\$&");

/**
 * Was this link chosen because of data that changes per row? Either its text
 * contains an identifier the user later entered, or its path contains one.
 */
function recordLink(e: RecordedEvent, observed: { input: InferredInput; value: string }[]) {
  const text = `${e.target?.text ?? ""} ${e.target?.name ?? ""}`.toLowerCase();
  const byText = observed.find((o) => o.input.type === "email" && text.includes(o.value.toLowerCase()));
  if (byText) {
    return {
      input: byText.input,
      locator: { strategy: "css" as const, value: `a:has-text("{{${byText.input.id}}}")`, weight: 90, rationale: "link text contained the value of this input" },
    };
  }
  const parts = safePath(e.target!.href!).split("/").filter(Boolean);
  for (const o of observed) {
    const at = parts.findIndex((p) => decodeURIComponent(p).toLowerCase() === o.value.toLowerCase());
    if (at < 0) continue;
    const head = at > 0 ? `${cssString(parts[at - 1]!)}/` : "";
    const tail = parts.slice(at + 1).map((p) => `/${cssString(p)}`).join("");
    return {
      input: o.input,
      locator: { strategy: "css" as const, value: `a[href$="/${head}{{${o.input.id}}}${tail}" i]`, weight: 90, rationale: "link address contained the value of this input" },
    };
  }
  return null;
}

function safePath(href: string): string {
  try {
    const u = new URL(href);
    return u.pathname;
  } catch {
    return href;
  }
}

function suggestName(events: RecordedEvent[]): string {
  const last = [...events].reverse().find((e) => e.type === "click");
  const verb = last ? (labelOf(last) || "Prepare") : "Prepare";
  const noun = events.some((e) => e.type === "select") ? "invoice email" : "task";
  const cleaned = verb.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40);
  return `${cleaned} ${noun}`;
}

function describe(events: RecordedEvent[]): string {
  const pages = [...new Set(events.map((e) => { try { return new URL(e.url).pathname; } catch { return e.url; } }))];
  const kinds = [...new Set(events.map((e) => e.type))];
  return `Recorded ${events.length} ${events.length === 1 ? "action" : "actions"} on ${pages.length} ${pages.length === 1 ? "page" : "pages"}: ${pages.join(" → ")}.`;
}

/** Optional, schema-validated model assistance. Never required for the demo. */
export const llmSuggestionSchema = z.object({
  name: z.string().min(3).max(80),
  description: z.string().max(400),
  candidateParameters: z.array(z.object({ id: z.string(), reason: z.string() })).max(20),
  ambiguities: z.array(z.string()).max(20),
});
