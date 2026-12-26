import { z } from "zod";

/**
 * Dohoro workflow format — versioned, declarative, allowlisted.
 * Nothing in this schema can express arbitrary code execution.
 */

export const locatorSchema = z.object({
  strategy: z.enum(["role", "testid", "label", "css", "text", "url"]),
  value: z.string().min(1),
  /** Higher weight = tried first. Semantic locators always outrank CSS. */
  weight: z.number().int().min(0).max(100).default(50),
  /** Why we believe this locator is stable (observed evidence, not a guess). */
  rationale: z.string().optional(),
});
export type Locator = z.infer<typeof locatorSchema>;

export const inputSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  type: z.enum(["string", "text", "email", "number", "date", "file-id", "enum"]),
  required: z.boolean().default(true),
  /** Concrete example observed during teaching, shown in the studio. */
  example: z.string().optional(),
  /** What a valid value looks like, used for preflight validation. */
  pattern: z.string().optional(),
  enumValues: z.array(z.string()).optional(),
  /** CSV column the user mapped this input to (batch runs only). */
  csvColumn: z.string().optional(),
  /** True when the value must be supplied at runtime (masked during teaching). */
  runtimeSupplied: z.boolean().default(false),
  help: z.string().optional(),
});
export type WorkflowInput = z.infer<typeof inputSchema>;

export const retryPolicySchema = z.object({
  max: z.number().int().min(0).max(5).default(1),
  backoffMs: z.number().int().min(0).max(30_000).default(250),
  /**
   * Classification decides whether a retry is safe.
   *  - read: safe to retry
   *  - local: deterministic local write, safe to recompute
   *  - external-write: never silently retried; reconcile or ask for review
   */
  classify: z.enum(["read", "local", "external-write"]).default("read"),
});

export const bindingsSchema = z.object({
  /** Literal or template value, e.g. "{{recipient}}" */
  value: z.string().optional(),
  /** Input id this value is bound to. */
  input: z.string().optional(),
  /** Deterministic transform applied to the bound input. */
  transform: z.enum(["none", "trim", "lower", "upper", "date-iso", "currency"]).default("none"),
});
export type Bindings = z.infer<typeof bindingsSchema>;

export const stepSchema = z.object({
  id: z.string().min(1),
  kind: z.enum([
    "navigate",
    "click",
    "fill",
    "select",
    "wait",
    "extract",
    "download",
    "transform",
    "template",
    "draft",
    "review",
    "press",
    "upload",
    "drag",
  ]),
  label: z.string().min(1),
  /** Candidate locators, ordered by weight. */
  locators: z.array(locatorSchema).default([]),
  /** Only for a drag step: where to drop what the locators find. */
  dropTarget: z.array(locatorSchema).optional(),
  bindings: z.array(bindingsSchema).default([]),
  timeoutMs: z.number().int().min(100).max(120_000).default(10_000),
  retries: retryPolicySchema.default({ max: 1, backoffMs: 250, classify: "read" }),
  /** Observable condition that proves the step worked. */
  expected: z
    .object({
      kind: z.enum(["url-contains", "visible-text", "element-count", "value", "none"]),
      value: z.string().default(""),
    })
    .default({ kind: "none", value: "" }),
  sideEffect: z.enum(["read", "local-write", "external-write"]).default("read"),
  /** Evidence captured while teaching (never executed, informational). */
  evidence: z
    .object({
      origin: z.string().optional(),
      url: z.string().optional(),
      observedAt: z.string().optional(),
      observedValue: z.string().optional(),
      accessibleName: z.string().optional(),
      note: z.string().optional(),
    })
    .optional(),
  /** Ambiguity surfaced during compilation; must be reviewed before a run. */
  ambiguity: z
    .object({
      reason: z.string(),
      options: z.array(z.string()).default([]),
      resolved: z.boolean().default(false),
    })
    .optional(),
  recovery: z.enum(["fail", "skip", "pause-for-repair"]).default("pause-for-repair"),
  excluded: z.boolean().default(false),
  /** Stop and ask a person before doing this (sending, saving, paying, deleting). */
  approval: z.boolean().default(false),
});
export type WorkflowStep = z.infer<typeof stepSchema>;

export const workflowSpecSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  version: z.number().int().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  /** URL prefixes the runner is allowed to touch. Enforced before every navigate. */
  allowedOrigins: z.array(z.string()).min(1),
  capabilities: z
    .array(z.enum(["navigate", "read-page", "local-write", "download", "review-gate"]))
    .default(["navigate", "read-page"]),
  inputs: z.array(inputSchema).default([]),
  steps: z.array(stepSchema).min(1),
  preconditions: z
    .array(z.object({ kind: z.enum(["origin-allowlist", "input-present", "session-free"]), detail: z.string() }))
    .default([]),
  postconditions: z
    .array(z.object({ kind: z.enum(["output-present", "no-external-send"]), detail: z.string() }))
    .default([]),
  review: z
    .object({
      required: z.boolean().default(true),
      kinds: z.array(z.enum(["message-draft", "file", "structured-change"])).default(["message-draft"]),
      note: z.string().default(""),
    })
    .default({ required: true, kinds: ["message-draft"], note: "" }),
  outputs: z
    .array(
      z.object({
        id: z.string(),
        kind: z.enum(["message-draft", "file", "text", "record"]),
        label: z.string(),
      }),
    )
    .default([]),
  /** Where the workflow came from — "observed" steps only ever come from recordings. */
  provenance: z
    .object({
      recordingId: z.string().optional(),
      compiledAt: z.string().optional(),
      llmAssisted: z.boolean().default(false),
      /** Set only when the user confirms the inferred mappings of this version. */
      reviewedAt: z.string().optional(),
      notes: z.array(z.string()).default([]),
    })
    .default({ llmAssisted: false, notes: [] }),
}).superRefine((spec, ctx) => {
  // An approval is remembered by step id, so two steps must never share one.
  for (const key of ["steps", "inputs"] as const) {
    const ids = spec[key].map((x) => x.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: [key], message: "Every id must be different." });
  }
  spec.inputs.forEach((input, i) => {
    if (!input.pattern) return;
    try {
      new RegExp(input.pattern);
    } catch {
      ctx.addIssue({ code: "custom", path: ["inputs", i, "pattern"], message: "This expected-format pattern is not a valid regular expression." });
    }
  });
});
export type WorkflowSpec = z.infer<typeof workflowSpecSchema>;

export const workflowPackageSchema = z.object({
  packageVersion: z.literal(1),
  exportedAt: z.string(),
  workflows: z.array(workflowSpecSchema),
  /** Never populated with credentials or session state. */
  includes: z.object({
    runData: z.boolean().default(false),
    credentials: z.literal(false).default(false),
    sessionState: z.literal(false).default(false),
    evidence: z.boolean().default(true),
  }),
});

export type WorkflowPackage = z.infer<typeof workflowPackageSchema>;

/** Fields that must never appear in an exported package or in logs. */
export const SECRET_KEY_PATTERN =
  /(password|passwd|secret|token|api[-_]?key|authorization|cookie|session|credential|private[-_]?key|bearer)/i;

export function validateSpec(raw: unknown): { ok: true; spec: WorkflowSpec } | { ok: false; errors: string[] } {
  const parsed = workflowSpecSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  }
  return { ok: true, spec: parsed.data };
}

/** Deep-scan a structure for secret-looking keys/values before export or logging. */
export function findSecrets(value: unknown, path: string[] = []): string[] {
  const hits: string[] = [];
  if (value && typeof value === "object") {
    if (Array.isArray(value)) {
      value.forEach((v, i) => hits.push(...findSecrets(v, [...path, String(i)])));
    } else {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (SECRET_KEY_PATTERN.test(k)) hits.push([...path, k].join("."));
        hits.push(...findSecrets(v, [...path, k]));
      }
    }
  } else if (typeof value === "string" && /bearer\s+[a-z0-9._-]{12,}/i.test(value)) {
    hits.push(path.join("."));
  }
  return hits;
}

/** Recursively remove secret-looking keys from a value (used by export). */
export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out as unknown as T;
  }
  return value;
}
