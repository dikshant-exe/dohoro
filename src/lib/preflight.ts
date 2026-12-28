import type { CsvRow, Mapping } from "@/lib/csv";
import { ATTACHMENT_INDEX } from "@/lib/portal/data";

export type MappingEntry = { kind: "column" | "fixed"; value: string };

/**
 * Deterministic mapping suggestion: email columns to email inputs, columns
 * that match attachment identifiers to the file input, name-matched columns
 * otherwise. Subject/message get fixed templates over row columns.
 */
export function suggestMapping(
  headers: string[],
  rows: CsvRow[],
  inputIds: { id: string; type: string }[],
): Record<string, MappingEntry> {
  const out: Record<string, MappingEntry> = {};
  const used = new Set<string>();
  const attachmentIds = new Set(ATTACHMENT_INDEX.map((a) => a.id.toLowerCase()));

  for (const input of inputIds) {
    if (input.type === "email") {
      // Best email-like column: most non-empty values parse as addresses.
      const scored = headers
        .filter((h) => !used.has(h))
        .map((h) => {
          const values = rows.map((r) => r[h]).filter((v) => !!v);
          if (!values.length) return { h, ratio: 0 };
          const hits = values.filter((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)).length;
          const named = /e-?mail|recipient|contact|to/.test(h.toLowerCase()) ? 0.25 : 0;
          return { h, ratio: hits / values.length + named };
        })
        .sort((a, b) => b.ratio - a.ratio);
      const best = scored[0];
      if (best && best.ratio >= 0.6) {
        out[input.id] = { kind: "column", value: best.h };
        used.add(best.h);
        continue;
      }
    }
    if (input.type === "file-id") {
      const col = headers.find((h) => {
        if (used.has(h)) return false;
        const hits = rows.filter((r) => r[h] && attachmentIds.has(r[h].toLowerCase())).length;
        return rows.length > 0 && hits >= Math.max(1, Math.ceil(rows.length / 2));
      });
      if (col) {
        out[input.id] = { kind: "column", value: col };
        used.add(col);
        continue;
      }
    }
    const exact = headers.find((h) => !used.has(h) && h.toLowerCase() === input.id.toLowerCase());
    if (exact) {
      out[input.id] = { kind: "column", value: exact };
      used.add(exact);
      continue;
    }
    const loose = headers.find((h) => !used.has(h) && h.toLowerCase().includes(input.id.toLowerCase().slice(0, 5)));
    if (loose && input.type !== "text" && input.type !== "string") {
      out[input.id] = { kind: "column", value: loose };
      used.add(loose);
      continue;
    }
    out[input.id] = { kind: "fixed", value: "" };
  }

  // Deterministic starter templates for inputs that are not columns: built
  // only from columns that actually exist, always editable, never a guess at
  // business rules the demonstration did not show.
  const pick = (...patterns: string[]) =>
    headers.find((h) => patterns.some((p) => new RegExp(p, "i").test(h)));
  const nameCol = pick("client_name", "name", "customer", "contact") ?? headers[0];
  const refCol = pick("invoice_number", "invoice", "number", "reference", "id") ?? headers[0];
  const amountCol = pick("amount", "total", "due", "value");
  const dateCol = pick("due_date", "date");

  for (const [inputId, entry] of Object.entries(out)) {
    if (entry.kind !== "fixed" || entry.value) continue;
    const type = inputIds.find((i) => i.id === inputId)?.type;
    if (type === "text") {
      const bits = [`Hello ${nameCol ? `{{${nameCol}}}` : ""}`.trim(), `please find invoice {{${refCol}}}`];
      if (amountCol) bits.push(`for {{${amountCol}}}`);
      if (dateCol) bits.push(`due {{${dateCol}}}`);
      out[inputId] = { kind: "fixed", value: `${bits.join(" ")}.` };
    } else {
      out[inputId] = { kind: "fixed", value: `Invoice {{${refCol}}}` };
    }
  }
  return out;
}

/** Expand `fixed:` templates into synthetic columns so preflight stays pure. */
export function applyMapping(
  rows: CsvRow[],
  mapping: Record<string, MappingEntry>,
): { rows: CsvRow[]; columnMapping: Mapping } {
  const columnMapping: Mapping = {};
  const expanded = rows.map((row) => {
    const r: CsvRow = { ...row };
    for (const [inputId, entry] of Object.entries(mapping)) {
      if ((entry?.kind !== "column" && entry?.kind !== "fixed") || typeof entry.value !== "string") {
        throw new Error(`The mapping for "${inputId}" must look like {"kind":"column","value":"a CSV column"} or {"kind":"fixed","value":"text"}.`);
      }
      if (entry.kind === "column") {
        columnMapping[inputId] = entry.value;
      } else {
        const colName = `__fixed_${inputId}`;
        r[colName] = entry.value.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, key: string) => row[key] ?? "");
        columnMapping[inputId] = colName;
      }
    }
    return r;
  });
  return { rows: expanded, columnMapping };
}

/** User-visible duplicate key: a stable identifying column from the CSV. */
export function duplicateKeyFor(headers: string[]): string[] {
  const preferred = ["client_name", "email", "contact_email", "id"].find((h) => headers.includes(h));
  if (preferred) return [preferred];
  const emailCol = headers.find((h) => h.toLowerCase().includes("email"));
  if (emailCol) return [emailCol];
  return headers.slice(0, 1);
}
