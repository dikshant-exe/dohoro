import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { db } from "@/db";
import { sql } from "drizzle-orm";
import { dataDir } from "@/lib/paths";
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
const MAX_BYTES = 500 * 1024 * 1024;

// The uploaded database is checked with Node's own SQLite, which lets go of the file as soon as it is
// closed. @libsql/client keeps it open until garbage collection, so on Windows it could not be moved.
const openSqlite = (file: string) => new (process.getBuiltinModule("node:sqlite").DatabaseSync)(file);

export async function createBackup(): Promise<Buffer> {
  const tmp = join(dataDir(), `backup-${Date.now()}.db`);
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
  let raw: Buffer;
  try {
    raw = gunzipSync(blob.subarray(MAGIC.length), { maxOutputLength: MAX_BYTES + 1024 * 1024 });
  } catch {
    throw new Error("That backup file is damaged.");
  }
  const entries: Entry[] = [];
  let at = 0;
  while (at < raw.length) {
    if (at + 8 > raw.length) throw new Error("That backup file is damaged.");
    const nameLen = raw.readUInt32BE(at);
    const dataLen = raw.readUInt32BE(at + 4);
    if (nameLen > 300 || at + 8 + nameLen + dataLen > raw.length) throw new Error("That backup file is damaged.");
    const name = raw.subarray(at + 8, at + 8 + nameLen).toString("utf8");
    entries.push({ name, data: raw.subarray(at + 8 + nameLen, at + 8 + nameLen + dataLen) });
    at += 8 + nameLen + dataLen;
  }
  for (const e of entries) {
    const ok = e.name === "db" || (e.name.startsWith("files/") && e.name.length > 6 && e.name.slice(6) === basename(e.name.slice(6)) && !e.name.slice(6).startsWith(".") && !/[\\/\0]/.test(e.name.slice(6)));
    if (!ok) throw new Error("That backup file contains something unexpected, so it was not used.");
  }
  if (entries.filter((e) => e.name === "db").length !== 1) throw new Error("That backup file has no database.");
  return entries;
}

/**
 * Checks the backup and sets it aside. Nothing changes until Dohoro restarts.
 * A backup is untrusted input: it is checked like an imported package, and nothing in it
 * arrives already approved. Everything must be reviewed again here.
 */
export async function stageRestore(blob: Buffer): Promise<{ workflows: number; files: number }> {
  const entries = parse(blob);
  const finalDir = pending();
  const dir = `${finalDir}.new`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "files"), { recursive: true });
  const dbPath = join(dir, "doneonce.db");
  writeFileSync(dbPath, entries.find((e) => e.name === "db")!.data);
  let workflows = 0;
  try {
    const database = openSqlite(dbPath);
    try {
      const check = database.prepare("PRAGMA integrity_check").all();
      if (String(check[0]?.integrity_check) !== "ok") throw new Error("integrity");
      // A real Dohoro database has tables and indexes only. Triggers and views could run code on our data.
      const extra = database.prepare("SELECT name FROM sqlite_master WHERE type IN ('trigger','view') LIMIT 1").all();
      if (extra.length) throw new Error("unexpected");
      workflows = Number(database.prepare("SELECT count(*) AS n FROM workflows").get()?.n ?? 0);
      // Nothing approved travels with a backup.
      for (const row of database.prepare("SELECT id, spec FROM workflow_versions").all()) {
        const spec = JSON.parse(String(row.spec)) as { provenance?: { reviewedAt?: unknown } };
        if (spec && typeof spec === "object" && spec.provenance && typeof spec.provenance === "object") {
          delete spec.provenance.reviewedAt;
          database.prepare("UPDATE workflow_versions SET spec = ? WHERE id = ?").run(JSON.stringify(spec), String(row.id));
        }
      }
      database.exec("UPDATE review_items SET status = 'pending', approved_hash = NULL, decided_at = NULL WHERE status = 'approved'");
      database.exec("UPDATE outbox SET status = 'draft', approved_hash = NULL WHERE status = 'approved'");
      // A send that was in progress has an unknown outcome. It must never be sent again silently.
      database.exec("UPDATE outbox SET status = 'uncertain' WHERE status = 'sending'");
    } finally {
      database.close();
    }
  } catch {
    rmSync(dir, { recursive: true, force: true });
    throw new Error("The database inside that backup is damaged or is not from Dohoro, so it was not used.");
  }
  let files = 0;
  for (const e of entries.filter((x) => x.name.startsWith("files/"))) {
    writeFileSync(join(dir, "files", e.name.slice(6)), e.data);
    files++;
  }
  // Only now replace any earlier staged restore, so a bad upload never destroys a good one.
  rmSync(finalDir, { recursive: true, force: true });
  renameSync(dir, finalDir);
  return { workflows, files };
}
