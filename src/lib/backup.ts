import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { is, sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { dataDir } from "@/lib/paths";
import { validateSpec } from "@/lib/workflow/schema";
import { hardenImported } from "@/lib/workflow/imported";
import { pendingDir as pending } from "@/lib/restore";

/**
 * Backup and restore of your work: workflows, run history, emails and uploaded files.
 *
 * Deliberately NOT included: saved passwords and keys, and website sign-ins. They
 * are tied to this computer's secure store and would be useless (or unsafe) elsewhere.
 * Add them again after restoring on a new computer.
 *
 * Restore is two steps so the database is never swapped while in use: the file is
 * checked and put aside, and it is applied the next time Dohoro starts. The old
 * data is kept next to it as a copy.
 */
const MAGIC = Buffer.from("DHBK1");
/** Limits that protect against archive bombs. A backup is untrusted input. */
export const LIMITS = {
  /** The file as uploaded. */
  packed: 200 * 1024 * 1024,
  /** Everything after unpacking. */
  unpacked: 300 * 1024 * 1024,
  /** Number of entries (the database plus uploaded files). */
  entries: 5000,
  /** One entry. */
  entry: 250 * 1024 * 1024,
  /** Unpacked/packed ratio allowed once the output is big. Real data compresses far less than this. */
  ratio: 100,
  ratioFrom: 32 * 1024 * 1024,
};
const MAX_BYTES = LIMITS.packed;

export async function createBackup(): Promise<Buffer> {
  const tmp = join(dataDir(), `backup-${randomUUID()}.db`);
  // A consistent copy even while Dohoro is running.
  await db.run(sql.raw(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`));
  try {
    const parts: Buffer[] = [];
    const add = (name: string, data: Buffer) => {
      const n = Buffer.from(name, "utf8");
      const head = Buffer.alloc(8);
      head.writeUInt32BE(n.length, 0);
      head.writeUInt32BE(data.length, 4);
      parts.push(head, n, data);
    };
    add("db", readFileSync(tmp));
    const dir = dataDir("files");
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (!name.startsWith(".") && statSync(path).isFile()) add(`files/${name}`, readFileSync(path));
    }
    const out = Buffer.concat([MAGIC, gzipSync(Buffer.concat(parts))]);
    if (out.length > MAX_BYTES) throw new Error("Your data is too large to back up in one file.");
    // Never hand out a backup that restore would refuse.
    try {
      parse(out);
    } catch (err) {
      throw new Error(`This backup could not be restored later, so it was not made. Check your uploaded files (names that differ only by capital letters, unusual characters, or very large amounts). ${(err as Error).message}`);
    }
    return out;
  } finally {
    rmSync(tmp, { force: true });
  }
}

interface Entry {
  name: string;
  data: Buffer;
}

function parse(blob: Buffer): Entry[] {
  if (blob.length < 8 || !blob.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("That is not a Dohoro backup file.");
  if (blob.length > LIMITS.packed) throw new Error("That file is too large to be a Dohoro backup.");
  let raw: Buffer;
  try {
    // maxOutputLength stops the unpacking itself, so a bomb never fills memory.
    raw = gunzipSync(blob.subarray(MAGIC.length), { maxOutputLength: LIMITS.unpacked });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE") throw new Error("That backup unpacks to far more data than a real backup holds, so it was not used.");
    throw new Error("That backup file is damaged.");
  }
  if (raw.length > LIMITS.ratioFrom && raw.length / blob.length > LIMITS.ratio) throw new Error("That backup unpacks to far more data than a real backup holds, so it was not used.");
  const entries: Entry[] = [];
  let at = 0;
  while (at < raw.length) {
    if (at + 8 > raw.length) throw new Error("That backup file is damaged.");
    const nameLen = raw.readUInt32BE(at);
    const dataLen = raw.readUInt32BE(at + 4);
    if (nameLen > 300 || dataLen > LIMITS.entry || at + 8 + nameLen + dataLen > raw.length) throw new Error("That backup file is damaged.");
    if (entries.length >= LIMITS.entries) throw new Error("That backup holds too many files, so it was not used.");
    const name = raw.subarray(at + 8, at + 8 + nameLen).toString("utf8");
    entries.push({ name, data: raw.subarray(at + 8 + nameLen, at + 8 + nameLen + dataLen) });
    at += 8 + nameLen + dataLen;
  }
  for (const e of entries) {
    const ok = e.name === "db" || (e.name.startsWith("files/") && e.name.length > 6 && e.name.slice(6) === basename(e.name.slice(6)) && !e.name.slice(6).startsWith(".") && !/[\\/\0:*?"<>|]/.test(e.name.slice(6)) && !/[. ]$/.test(e.name) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(e.name.slice(6)));
    if (!ok) throw new Error("That backup file contains something unexpected, so it was not used.");
  }
  // The same name twice (or names that differ only by capitals, which collide on Windows and macOS) is refused.
  const seen = new Set<string>();
  for (const e of entries) {
    const key = e.name.toLowerCase().normalize("NFC");
    if (seen.has(key)) throw new Error("That backup file contains something unexpected, so it was not used.");
    seen.add(key);
  }
  if (entries.filter((e) => e.name === "db").length !== 1) throw new Error("That backup file has no database.");
  return entries;
}

// Loaded only when a restore is checked: on Node 22 loading it prints an "experimental" notice.
const openSqlite = (file: string) => new (process.getBuiltinModule("node:sqlite").DatabaseSync)(file);

const NEWER = "That backup was made by a newer version of Dohoro. Update Dohoro, then restore it.";

/**
 * A restored database is upgraded when Dohoro next starts. If that upgrade would fail, Dohoro
 * would not open at all, so it is rehearsed now on a throwaway copy.
 */
function proveUsable(dbPath: string) {
  const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });
  const known = new Set(migrations.map((m) => m.folderMillis));
  const trial = `${dbPath}.trial`;
  copyFileSync(dbPath, trial);
  const copy = openSqlite(trial);
  try {
    const applied = copy.prepare("SELECT created_at FROM __drizzle_migrations").all().map((r) => Number(r.created_at));
    if (applied.some((at) => at > Math.max(...known))) throw new Error(NEWER);
    if (!applied.length || applied.some((at) => !known.has(at))) throw new Error("unknown history");
    // The same rule Drizzle uses at start: run whatever is newer than the last one recorded.
    const last = Math.max(...applied);
    copy.exec("PRAGMA foreign_keys = OFF");
    for (const m of migrations.filter((x) => x.folderMillis > last)) for (const statement of m.sql) copy.exec(statement);
    // Every table and column this version reads must be there.
    for (const table of Object.values(schema)) {
      if (!is(table, SQLiteTable)) continue;
      const { name, columns } = getTableConfig(table);
      copy.prepare(`SELECT ${columns.map((c) => `"${c.name}"`).join(", ")} FROM "${name}" LIMIT 1`).all();
    }
  } finally {
    copy.close();
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(trial + suffix, { force: true });
  }
}

/**
 * The database checks use Node's own SQLite, not the app's driver: it lets go of the file the moment
 * it is closed, so no copy of your data stays locked (and undeletable) on Windows.
 */
function checkAndDisarm(dbPath: string, ownPort: string): number {
  const staged = openSqlite(dbPath);
  try {
    if (String(staged.prepare("PRAGMA integrity_check").get()?.integrity_check) !== "ok") throw new Error("integrity");
    // A real Dohoro database has tables and indexes only. Triggers and views could run code on our data.
    if (staged.prepare("SELECT name FROM sqlite_master WHERE type IN ('trigger','view') LIMIT 1").get()) throw new Error("unexpected");
    // Every change below must land in the one file that is kept, never in a separate write-ahead log.
    staged.exec("PRAGMA journal_mode = DELETE");
    proveUsable(dbPath);
    const workflows = Number(staged.prepare("SELECT count(*) AS n FROM workflows").get()?.n ?? 0);
    // Nothing approved travels with a backup.
    const save = staged.prepare("UPDATE workflow_versions SET spec = ? WHERE id = ?");
    for (const row of staged.prepare("SELECT id, spec FROM workflow_versions").all()) {
      // Every stored workflow is checked and hardened like an imported one: a crafted backup
      // cannot bring in an unchecked workflow, a hostile pattern, or steps that skip approval.
      const checked = validateSpec(JSON.parse(String(row.spec)));
      if (!checked.ok) throw new Error("spec");
      const safe = hardenImported(checked.spec, ownPort, { ownSaved: true });
      if ("error" in safe) throw new Error("spec");
      save.run(JSON.stringify(safe.spec), String(row.id));
    }
    // What was already sent stays as history (the send route refuses it). Everything else needs approval again.
    staged.exec("UPDATE review_items SET status = 'pending', approved_hash = NULL, decided_at = NULL, payload = json_remove(payload, '$.deliveredAt') WHERE status = 'approved' AND (kind = 'structured-change' OR json_extract(payload, '$.sentAt') IS NULL)");
    staged.exec("UPDATE outbox SET status = 'draft', approved_hash = NULL WHERE status = 'approved'");
    // A send that was in progress has an unknown outcome. It must never be sent again silently.
    staged.exec("UPDATE outbox SET status = 'uncertain' WHERE status = 'sending'");
    return workflows;
  } finally {
    staged.close();
  }
}

/**
 * The checked upload becomes the pending restore. Renaming the folder is one step, so a restore is
 * either wholly waiting or not there.
 */
function promote(dir: string, finalDir: string) {
  rmSync(finalDir, { recursive: true, force: true, maxRetries: 5 });
  renameSync(dir, finalDir);
}

/**
 * Checks the backup and sets it aside. Nothing changes until Dohoro restarts.
 * A backup is untrusted input: it is checked like an imported package, and nothing in it
 * arrives already approved. Everything must be reviewed again here.
 */
export async function stageRestore(blob: Buffer, ownPort = process.env.DONEONCE_PORT ?? "3000"): Promise<{ workflows: number; files: number }> {
  const entries = parse(blob);
  const finalDir = pending();
  // Its own folder for each upload, so two at once cannot overwrite each other's half-checked copy.
  const dir = `${finalDir}.new-${randomUUID()}`;
  mkdirSync(join(dir, "files"), { recursive: true });
  const dbPath = join(dir, "doneonce.db");
  writeFileSync(dbPath, entries.find((e) => e.name === "db")!.data);
  let workflows: number;
  try {
    workflows = checkAndDisarm(dbPath, ownPort);
  } catch (err) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    if ((err as Error).message === NEWER) throw err;
    throw new Error("The database inside that backup is damaged or is not from Dohoro, so it was not used.");
  }
  let files = 0;
  for (const e of entries.filter((x) => x.name.startsWith("files/"))) {
    writeFileSync(join(dir, "files", e.name.slice(6)), e.data);
    files++;
  }
  // Only now replace any earlier staged restore, so a bad upload never destroys a good one.
  promote(dir, finalDir);
  return { workflows, files };
}
