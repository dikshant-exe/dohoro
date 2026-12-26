import type { WorkflowSpec } from "@/lib/workflow/schema";

export interface InputIssue {
  inputId: string;
  message: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Single-run input validation against the workflow's declared input schema. */
export function validateRunInput(spec: WorkflowSpec, values: Record<string, unknown>): InputIssue[] {
  const issues: InputIssue[] = [];
  for (const input of spec.inputs) {
    const raw = values[input.id];
    const value = raw === undefined || raw === null ? "" : String(raw).trim();
    if (input.required && !value) {
      issues.push({ inputId: input.id, message: `"${input.label}" is required.` });
      continue;
    }
    if (!value) continue;
    if (input.type === "email" && !EMAIL_RE.test(value)) {
      issues.push({ inputId: input.id, message: `"${value}" is not a valid email address for "${input.label}".` });
    }
    if (input.type === "number" && Number.isNaN(Number(value))) {
      issues.push({ inputId: input.id, message: `"${value}" is not a number for "${input.label}".` });
    }
    if (input.type === "date" && Number.isNaN(Date.parse(value))) {
      issues.push({ inputId: input.id, message: `"${value}" is not a date for "${input.label}". Use YYYY-MM-DD.` });
    }
    if (input.pattern && !new RegExp(input.pattern).test(value)) {
      issues.push({ inputId: input.id, message: `"${value}" does not match the expected format for "${input.label}".` });
    }
    if (input.enumValues?.length && !input.enumValues.includes(value)) {
      issues.push({ inputId: input.id, message: `"${value}" must be one of: ${input.enumValues.join(", ")}.` });
    }
  }
  return issues;
}

/** Keeps only the values the workflow declares, so nothing hidden can reach a step or an approval. */
export function declaredOnly(spec: { inputs: { id: string }[] }, input: Record<string, unknown>): Record<string, unknown> {
  const ids = new Set(spec.inputs.map((i) => i.id));
  return Object.fromEntries(Object.entries(input).filter(([k]) => ids.has(k)));
}
