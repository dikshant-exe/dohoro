/**
 * CSV parsing, typing, preflight validation, duplicate detection and
 * attachment matching. Everything here is deterministic and pure so it can
 * be unit-tested without a browser.
 */

export type CsvRow = Record<string, string>;

export interface ParsedCsv {
  headers: string[];
  rows: CsvRow[];
  errors: { line: number; message: string }[];
}

/**
 * Far more than any run or email list allows (5,000 rows), and few enough that reading a file cannot
 * use up the memory: each row is held with every column.
 */
const MAX_COLUMNS = 200;
const MAX_LINES = 10_000;

/** A file's text, or an error if it is not UTF-8: guessing would change people's names unnoticed. */
export async function readCsvFile(file: Blob): Promise<string> {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error("This file is not saved as UTF-8, so letters such as é would come out wrong. In your spreadsheet, save it as “CSV UTF-8” and choose it again.");
  }
}

/** RFC4180-ish parser with quoted fields, embedded commas/newlines and BOM handling. */
export function parseCsv(text: string): ParsedCsv {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  let line = 1;
  let quoteLine = 0;
  const tooBig = (message: string): ParsedCsv => ({ headers: [], rows: [], errors: [{ line, message }] });
  for (let i = 0; i < src.length; i++) {
    let c = src[i];
    // A lone carriage return ends a line too (older Mac files).
    if (c === "\r" && !inQuotes && src[i + 1] !== "\n") c = "\n";
    if (row.length >= MAX_COLUMNS) return tooBig(`This file has more than ${MAX_COLUMNS} columns. Remove the ones you do not need.`);
    if (rows.length > MAX_LINES) return tooBig(`This file has more than ${MAX_LINES.toLocaleString("en-US")} rows. Split it into smaller files.`);
    if (c === "\n") line++;
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"' && !field.trim()) {
      // Only a quote that starts a value opens a quoted one: 5" pipe is just text.
      field = "";
      inQuotes = true;
      quoteLine = line;
    } else if (c === ",") {
      row.push(field); field = "";
    } else if (c === "\n") {
      row.push(field); field = ""; rows.push(row); row = [];
    } else if (c === "\r") {
      // ignore; handled by \n
    } else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }

  const errors: ParsedCsv["errors"] = [];
  if (!rows.length) return { headers: [], rows: [], errors: [{ line: 0, message: "The file is empty." }] };
  const headers = rows[0].map((h, i) => h.trim() || `column_${i + 1}`);
  const dupes = headers.filter((h, i) => headers.indexOf(h) !== i);
  // Without this, everything after a stray quote would vanish into one cell.
  if (inQuotes) errors.push({ line: quoteLine, message: `A quote opened on line ${quoteLine} is never closed, so the rows after it cannot be read. Add the missing " and try again.` });
  if (dupes.length) errors.push({ line: 1, message: `Duplicate column name(s): ${[...new Set(dupes)].join(", ")}.` });

  const out: CsvRow[] = [];
  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    if (r.every((c) => c.trim() === "")) return;
    if (r.length > headers.length) {
      errors.push({ line, message: `Row has ${r.length} values but the header declares ${headers.length} columns.` });
    }
    const obj: CsvRow = {};
    headers.forEach((h, i) => { obj[h] = (r[i] ?? "").trim(); });
    out.push(obj);
  });
  return { headers, rows: out, errors };
}

export type ColumnType = "string" | "email" | "number" | "date" | "file-id";

export function inferColumnType(values: string[]): ColumnType {
  const nonEmpty = values.filter((v) => v !== "");
  if (!nonEmpty.length) return "string";
  if (nonEmpty.every((v) => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(v))) return "email";
  if (nonEmpty.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)))) return "date";
  if (nonEmpty.every((v) => /^-?\d+(\.\d+)?$/.test(v))) return "number";
  return "string";
}

export interface Mapping {
  /** input id -> csv column */
  [inputId: string]: string | undefined;
}

export interface PreflightIssue {
  rowIndex: number;
  field: string;
  code: "missing-column" | "invalid-email" | "empty-value" | "invalid-format" | "duplicate-key" | "missing-attachment" | "ambiguous-attachment" | "unknown-value";
  message: string;
  hint?: string;
}

export interface PreflightResult {
  ok: boolean;
  issues: PreflightIssue[];
  /** Rows eligible to run, in file order. */
  eligible: { rowIndex: number; input: Record<string, string>; rowKey: string }[];
  duplicates: { rowKey: string; rowIndexes: number[] }[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export interface AttachmentIndexEntry {
  /** Explicit identifier, e.g. INV-1041 */
  id: string;
  /** File name the runner will download, e.g. INV-1041.pdf */
  file: string;
  label: string;
  ownerRef?: string;
}

/**
 * Validate mapped rows against the workflow input schema, detect duplicates
 * with a user-visible key, and resolve attachments by explicit identifier.
 * Missing or ambiguous attachment matches block the row — never guessed.
 */
export function preflight(opts: {
  rows: CsvRow[];
  mapping: Mapping;
  inputs: { id: string; label: string; type: string; required: boolean; pattern?: string }[];
  /** Key used for duplicate detection; must be visible to the user. */
  duplicateKey: string[];
  attachments?: AttachmentIndexEntry[];
}): PreflightResult {
  const issues: PreflightIssue[] = [];
  const eligible: PreflightResult["eligible"] = [];
  const keyCounts = new Map<string, number[]>();

  opts.rows.forEach((row, rowIndex) => {
    const input: Record<string, string> = {};
    const rowIssues: PreflightIssue[] = [];

    for (const spec of opts.inputs) {
      const col = opts.mapping[spec.id];
      if (!col) {
        if (spec.required) {
          rowIssues.push({
            rowIndex, field: spec.id, code: "missing-column",
            message: `"${spec.label}" is not mapped to a CSV column.`,
            hint: `Choose a column in the mapping table before running.`,
          });
        }
        continue;
      }
      if (!(col in row)) {
        rowIssues.push({
          rowIndex, field: col, code: "missing-column",
          message: `Column "${col}" is missing from the CSV.`,
          hint: `Expected a column named "${col}". Re-export the file or fix the mapping.`,
        });
        continue;
      }
      const value = (row[col] ?? "").trim();
      input[spec.id] = value;

      if (spec.required && value === "") {
        rowIssues.push({
          rowIndex, field: col, code: "empty-value",
          message: `Row ${rowIndex + 2}: "${col}" is empty but "${spec.label}" is required.`,
          hint: `Fill the cell or exclude row ${rowIndex + 2}.`,
        });
        continue;
      }
      if (value === "") continue;
      if (spec.type === "email" && !EMAIL_RE.test(value)) {
        rowIssues.push({
          rowIndex, field: col, code: "invalid-email",
          message: `Row ${rowIndex + 2}: "${value}" is not a valid email address.`,
          hint: `Check for a missing "@" or a typo in the domain, e.g. name@company.com.`,
        });
      }
      if (spec.type === "number" && !/^-?\d+(\.\d+)?$/.test(value)) {
        rowIssues.push({ rowIndex, field: col, code: "invalid-format", message: `Row ${rowIndex + 2}: "${value}" is not a number.` });
      }
      if (spec.pattern && !new RegExp(spec.pattern).test(value)) {
        rowIssues.push({
          rowIndex, field: col, code: "invalid-format",
          message: `Row ${rowIndex + 2}: "${value}" does not match the expected format for "${spec.label}".`,
        });
      }
    }

    // Attachment resolution by explicit identifier only.
    const attInput = opts.inputs.find((i) => i.type === "file-id");
    if (attInput && opts.attachments && opts.attachments.length) {
      const rawId = input[attInput.id] ?? "";
      if (rawId) {
        const matches = opts.attachments.filter(
          (a) => a.id.toLowerCase() === rawId.toLowerCase() || a.file.toLowerCase() === rawId.toLowerCase(),
        );
        if (matches.length === 0) {
          rowIssues.push({
            rowIndex, field: attInput.id, code: "missing-attachment",
            message: `Row ${rowIndex + 2}: no attachment found for identifier "${rawId}".`,
            hint: `Available identifiers: ${opts.attachments.slice(0, 5).map((a) => a.id).join(", ")}${opts.attachments.length > 5 ? ", …" : ""}. The row is blocked until the identifier matches exactly one file.`,
          });
        } else if (matches.length > 1) {
          rowIssues.push({
            rowIndex, field: attInput.id, code: "ambiguous-attachment",
            message: `Row ${rowIndex + 2}: identifier "${rawId}" matches ${matches.length} attachments (${matches.map((m) => m.file).join(", ")}).`,
            hint: `Make the identifier unique in the CSV; Dohoro will not guess which file to attach.`,
          });
        } else {
          input[attInput.id] = matches[0].id;
          input.__attachmentFile = matches[0].file;
        }
      }
    }

    // Duplicate detection on the user-visible key.
    const keyParts = opts.duplicateKey.map((c) => (row[c] ?? "").trim());
    const rowKey = keyParts.join(" · ");
    if (rowKey.trim() && !rowIssues.some((i) => i.code === "missing-column")) {
      const list = keyCounts.get(rowKey) ?? [];
      list.push(rowIndex);
      keyCounts.set(rowKey, list);
    }

    if (rowIssues.length === 0) eligible.push({ rowIndex, input, rowKey });
    else issues.push(...rowIssues);
  });

  const duplicates: PreflightResult["duplicates"] = [];
  for (const [rowKey, rowIndexes] of keyCounts) {
    if (rowIndexes.length > 1) {
      duplicates.push({ rowKey, rowIndexes });
      // The FIRST occurrence runs; every later occurrence is blocked, so the
      // user-visible key is processed exactly once and the conflict is loud.
      const [first, ...later] = rowIndexes;
      for (const idx of later) {
        issues.push({
          rowIndex: idx, field: opts.duplicateKey.join("+"), code: "duplicate-key",
          message: `Row ${idx + 2} duplicates row ${first! + 2} (key: ${rowKey}).`,
          hint: `Duplicate rows are blocked so a client is not processed twice from one import. Row ${first! + 2} will run; remove or correct this row, then re-import.`,
        });
      }
    }
  }

  const blocked = new Set(issues.map((i) => i.rowIndex));
  return {
    ok: issues.length === 0,
    issues,
    eligible: eligible.filter((e) => !blocked.has(e.rowIndex)),
    duplicates,
  };
}

/** Minimal, dependency-free CSV writer used for result exports. */
export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? "" : String(v);
    // A spreadsheet would run a cell starting like a formula. Page text must stay text.
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\r\n");
}
