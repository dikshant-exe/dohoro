import { randomUUID } from "node:crypto";
import { closeSync, copyFileSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createGunzip, createGzip } from "node:zlib";
import { once } from "node:events";
import { Readable } from "node:stream";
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

export async function createBackup(): Promise<Buffer> {
  const tmp = join(dataDir(), `backup-${randomUUID()}.db`);
  // A consistent copy even while Dohoro is running.
  await db.run(sql.raw(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`));
  try {
    const entries = [{ name: "db", path: tmp }];
    const dir = dataDir("files");
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (!name.startsWith(".") && statSync(path).isFile()) entries.push({ name: `files/${name}`, path });
    }
    return await pack(entries);
  } finally {
    rmSync(tmp, { force: true });
  }
}

const DAMAGED = "That backup file is damaged.";
const BOMB = "That backup unpacks to far more data than a real backup holds, so it was not used.";
const UNEXPECTED = "That backup file contains something unexpected, so it was not used.";

/** The rules for what a backup may hold, shared by making one and reading one so they cannot differ. */
function rules() {
  const seen = new Set<string>();
  let total = 0;
  return {
    entry(name: string, size: number) {
      if (Buffer.byteLength(name) > 300 || size > LIMITS.entry) throw new Error(DAMAGED);
      if (seen.size >= LIMITS.entries) throw new Error("That backup holds too many files, so it was not used.");
      const file = name.slice(6);
      const ok = name === "db" || (name.startsWith("files/") && file.length > 0 && file === basename(file) && !file.startsWith(".") && !/[\\/\0:*?"<>|]/.test(file) && !/[. ]$/.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(file));
      // The same name twice (or names that differ only by capitals, which collide on Windows and macOS) is refused.
      const key = name.toLowerCase().normalize("NFC");
      if (!ok || seen.has(key)) throw new Error(UNEXPECTED);
      seen.add(key);
    },
    /** `unpacked` bytes have gone in or come out so far, of a file `packed` bytes long. */
    size(more: number, packed: number) {
      total += more;
      if (total > LIMITS.unpacked || (total > LIMITS.ratioFrom && total / packed > LIMITS.ratio)) throw new Error(BOMB);
    },
    finish() {
      if (!seen.has("db")) throw new Error("That backup file has no database.");
    },
  };
}

/** Compresses one file at a time, so a large backup is not held in memory several times over. */
async function pack(entries: { name: string; path: string }[]): Promise<Buffer> {
  const gzip = createGzip();
  const out: Buffer[] = [MAGIC];
  let packed = MAGIC.length;
  gzip.on("data", (chunk: Buffer) => {
    out.push(chunk);
    packed += chunk.length;
  });
  const done = once(gzip, "end");
  const write = async (data: Buffer) => {
    if (!gzip.write(data)) await once(gzip, "drain");
  };
  const rule = rules();
  let total = 0;
  // Never hand out a backup that restore would refuse.
  const refused = (err: unknown) => new Error(`This backup could not be restored later, so it was not made. Check your uploaded files (names that differ only by capital letters, unusual characters, or very large amounts). ${(err as Error).message}`);
  for (const { name, path } of entries) {
    const data = readFileSync(path);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(Buffer.byteLength(name), 0);
    head.writeUInt32BE(data.length, 4);
    total += 8 + Buffer.byteLength(name) + data.length;
    try {
      rule.entry(name, data.length);
      // The ratio needs the finished size, so only the plain size is checked on the way.
      rule.size(8 + Buffer.byteLength(name) + data.length, Infinity);
    } catch (err) {
      throw refused(err);
    }
    await write(Buffer.concat([head, Buffer.from(name, "utf8")]));
    await write(data);
    if (packed > LIMITS.packed) break;
  }
  gzip.end();
  await done;
  if (packed > LIMITS.packed) throw new Error("Your data is too large to back up in one file.");
  if (total > LIMITS.ratioFrom && total / packed > LIMITS.ratio) throw refused(new Error(BOMB));
  return Buffer.concat(out);
}

/** Checks a backup while writing what it holds into `dir`, never unpacking the whole of it at once. */
async function unpack(blob: Buffer, dir: string): Promise<{ files: number }> {
  if (blob.length < 8 || !blob.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("That is not a Dohoro backup file.");
  if (blob.length > LIMITS.packed) throw new Error("That file is too large to be a Dohoro backup.");
  const rule = rules();
  let files = 0;
  let pending = Buffer.alloc(0); // a header or name not yet complete
  let fd: number | null = null;
  let left = 0; // bytes of the current entry still to come
  const gunzip = createGunzip();
  Readable.from((function* () {
    for (let at = MAGIC.length; at < blob.length; at += 1 << 20) yield blob.subarray(at, at + (1 << 20));
  })()).pipe(gunzip);
  try {
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      rule.size(chunk.length, blob.length);
      let rest: Buffer = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      pending = Buffer.alloc(0);
      while (rest.length || (fd !== null && !left)) {
        if (fd !== null) {
          const part = rest.subarray(0, left);
          if (part.length) writeFileSync(fd, part);
          left -= part.length;
          rest = rest.subarray(part.length);
          if (left) break;
          closeSync(fd);
          fd = null;
          continue;
        }
        const nameLength = rest.length >= 8 ? rest.readUInt32BE(0) : 0;
        if (nameLength > 300) throw new Error(DAMAGED);
        if (rest.length < 8 + nameLength) {
          pending = Buffer.from(rest);
          break;
        }
        const name = rest.subarray(8, 8 + nameLength).toString("utf8");
        left = rest.readUInt32BE(4);
        // More than a whole backup may hold: refused before any of it is unpacked.
        if (left > LIMITS.unpacked) throw new Error(BOMB);
        rule.entry(name, left);
        if (name !== "db") files++;
        fd = openSync(name === "db" ? join(dir, "doneonce.db") : join(dir, "files", name.slice(6)), "wx");
        rest = rest.subarray(8 + nameLength);
      }
    }
  } catch (err) {
    if (/^Z_/.test((err as NodeJS.ErrnoException).code ?? "")) throw new Error(DAMAGED);
    throw err;
  } finally {
    if (fd !== null) closeSync(fd);
  }
  if (pending.length || left) throw new Error(DAMAGED);
  rule.finish();
  return { files };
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
 * The backup's rows are copied into tables this version builds itself. Its own table definitions are
 * never used: a default, constraint or index planted there would change how Dohoro behaves later.
 */
function rebuild(dbPath: string) {
  const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });
  const clean = `${dbPath}.clean`;
  const db = openSqlite(clean);
  try {
    db.exec("PRAGMA foreign_keys = OFF");
    db.prepare("ATTACH DATABASE ? AS old").run(dbPath);
    const last = Number(db.prepare("SELECT max(created_at) AS n FROM old.__drizzle_migrations").get()?.n);
    for (const m of migrations.filter((x) => x.folderMillis <= last)) for (const statement of m.sql) db.exec(statement);
    db.exec("CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)");
    const columns = (schemaName: string, table: string) => db.prepare(`PRAGMA ${schemaName}.table_info("${table}")`).all().map((c) => String(c.name));
    db.exec("BEGIN");
    for (const { name } of db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
      const there = new Set(columns("old", String(name)));
      const shared = columns("main", String(name)).filter((c) => there.has(c)).map((c) => `"${c}"`).join(", ");
      db.exec(`INSERT INTO main."${name}" (${shared}) SELECT ${shared} FROM old."${name}"`);
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  renameSync(clean, dbPath);
}

/** SQLite accepts any value in any column. One that Dohoro cannot read would break whole pages. */
function proveReadable(db: ReturnType<typeof openSqlite>) {
  const present = new Set(db.prepare("SELECT m.name || '.' || c.name AS n FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type = 'table'").all().map((r) => String(r.n)));
  for (const table of Object.values(schema)) {
    if (!is(table, SQLiteTable)) continue;
    const { name, columns } = getTableConfig(table);
    for (const column of columns) {
      // A column added by a newer migration than the backup's is filled in at the next start.
      if (!present.has(`${name}.${column.name}`)) continue;
      const c = `"${column.name}"`;
      let wrong = "";
      if (column.columnType === "SQLiteTextJson") {
        const list = column.name === "events" || column.name === "attachments";
        wrong = `typeof(${c}) != 'text' OR NOT json_valid(${c})${list ? ` OR CASE WHEN json_valid(${c}) THEN json_type(${c}) != 'array' END` : ""}`;
      } else if (column.columnType === "SQLiteTimestamp") wrong = `typeof(${c}) NOT IN ('integer', 'real')`;
      if (wrong && db.prepare(`SELECT 1 FROM "${name}" WHERE ${c} IS NOT NULL AND (${wrong}) LIMIT 1`).get()) throw new Error("unreadable value");
    }
  }
}

/**
 * The database checks use Node's own SQLite, not the app's driver: it lets go of the file the moment
 * it is closed, so no copy of your data stays locked (and undeletable) on Windows.
 */
function checkAndDisarm(dbPath: string, ownPort: string): number {
  const uploaded = openSqlite(dbPath);
  try {
    if (String(uploaded.prepare("PRAGMA integrity_check").get()?.integrity_check) !== "ok") throw new Error("integrity");
    // A real Dohoro database has tables and indexes only. Triggers, views and virtual tables could run code on our data.
    if (uploaded.prepare("SELECT name FROM sqlite_master WHERE type IN ('trigger','view') OR sql LIKE 'CREATE VIRTUAL%' LIMIT 1").get()) throw new Error("unexpected");
    // A write-ahead log asked for by the backup is folded back into the one file.
    uploaded.exec("PRAGMA journal_mode = DELETE");
    proveUsable(dbPath);
  } finally {
    uploaded.close();
  }
  rebuild(dbPath);
  const staged = openSqlite(dbPath);
  try {
    proveReadable(staged);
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
  const finalDir = pending();
  // Its own folder for each upload, so two at once cannot overwrite each other's half-checked copy.
  const dir = `${finalDir}.new-${randomUUID()}`;
  mkdirSync(join(dir, "files"), { recursive: true });
  let workflows: number;
  let files: number;
  try {
    ({ files } = await unpack(blob, dir));
    try {
      workflows = checkAndDisarm(join(dir, "doneonce.db"), ownPort);
    } catch (err) {
      if ((err as Error).message === NEWER) throw err;
      throw new Error("The database inside that backup is damaged or is not from Dohoro, so it was not used.");
    }
  } catch (err) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    throw err;
  }
  // Only now replace any earlier staged restore, so a bad upload never destroys a good one.
  promote(dir, finalDir);
  return { workflows, files };
}
