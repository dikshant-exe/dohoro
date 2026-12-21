import { homedir, tmpdir } from "node:os";
import { resolve } from "node:path";

/**
 * Text that is safe to show a person or return from an API: local file paths and
 * low-level database or file-system wording are replaced. The full original goes to the
 * local error log (src/lib/log.ts) for whoever has to fix the problem.
 */
const ROOTS = "home|Users|root|tmp|var|etc|opt|usr|mnt|private|app|srv|snap|Volumes|run|proc|Library|Applications|data|workspace|build|dist";

export function stripPaths(text: string): string {
  let out = text;
  for (const known of [process.cwd(), process.env.DONEONCE_DATA ? resolve(process.env.DONEONCE_DATA) : undefined, homedir(), tmpdir()]) {
    if (known && known.length > 3) out = out.split(known).join("[local folder]");
  }
  return out
    .replace(/file:\/\/\/?[^\s"'`)\]]+/gi, "[local file]")
    .replace(/\b[A-Za-z]:[\\/][^\s"'`)\]<>|*?]*/g, "[local file]")
    .replace(/\\\\[\w.$-]+\\[^\s"'`)\]]*/g, "[local file]")
    .replace(new RegExp(`(?<![\\w:/.@%~-])/(?:${ROOTS})(?:/[^\\s"'\`)\\]<>|*?]*)?`, "g"), "[local file]")
    .replace(/(?<![\w])~\/[^\s"'`)\]]*/g, "[local file]");
}

/** The friendly wording for common low-level failures, else the path-free text. */
export function safeMessage(raw: string): string {
  if (/SQLITE_BUSY|database is locked/i.test(raw)) return "Dohoro's data file is busy. Try again in a moment.";
  if (/SQLITE_FULL|ENOSPC|no space left/i.test(raw)) return "The disk is full, so Dohoro could not save that.";
  if (/SQLITE_CORRUPT|malformed|not a database/i.test(raw)) return "Dohoro's data file looks damaged. Restore a backup, or contact support through the Issues page.";
  if (/SQLITE_|LibsqlError|SQL_|no such table|no such column|constraint failed/i.test(raw)) return "Dohoro could not save that. Try again, and report it if it keeps happening.";
  if (/EACCES|EPERM|EROFS/.test(raw)) return "Dohoro is not allowed to use a file or folder it needs. Check the folder's permissions.";
  if (/ENOENT|no such file or directory/i.test(raw)) return "A file Dohoro needed is missing.";
  if (/EEXIST|EBUSY|EMFILE|ENFILE|EISDIR|ENOTDIR/.test(raw)) return "Dohoro could not use a file it needed. Try again.";
  return stripPaths(raw);
}
