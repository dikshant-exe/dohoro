import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DB_FILE } from "@/db/path";
import { dataDir } from "@/lib/paths";
import { logError } from "@/lib/log";

// Kept apart from backup.ts on purpose: this runs before the database is opened.
export const pendingDir = () => join(dataDir(), "restore-pending");

export const restorePending = () => existsSync(join(pendingDir(), "doneonce.db"));

/** Run once at start, before the database is opened. Keeps the old data as a copy. */
export function applyPendingRestore(): boolean {
  const dir = pendingDir();
  if (!existsSync(join(dir, "doneonce.db"))) return false;
  let keep = "";
  const moved: string[] = [];
  const added: string[] = [];
  let replaced = false;
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    keep = join(dataDir(), `before-restore-${stamp}`);
    mkdirSync(join(keep, "files"), { recursive: true });
    // The safety copy includes the write-ahead log: after a crash the newest work may be only there.
    for (const suffix of ["", "-wal", "-shm"]) {
      if (existsSync(DB_FILE + suffix)) copyFileSync(DB_FILE + suffix, join(keep, `doneonce.db${suffix}`));
    }
    for (const name of readdirSync(dataDir("files"))) {
      if (name.startsWith(".")) continue;
      renameSync(join(dataDir("files"), name), join(keep, "files", name));
      moved.push(name);
    }
    // The files go in first: the database is the last thing swapped, so a failure leaves the old one whole.
    for (const name of readdirSync(join(dir, "files"))) {
      renameSync(join(dir, "files", name), join(dataDir("files"), name));
      added.push(name);
    }
    // Only now that nothing else can fail: an old log must not be replayed into the new database.
    for (const suffix of ["-wal", "-shm"]) rmSync(DB_FILE + suffix, { force: true });
    renameSync(join(dir, "doneonce.db"), DB_FILE);
    replaced = true;
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch (err) {
    logError("restore", err);
    if (!replaced) {
      // Put your own files back. The staged restore stays, to be tried at the next start.
      try {
        for (const name of added) renameSync(join(dataDir("files"), name), join(dir, "files", name));
        for (const name of moved) renameSync(join(keep, "files", name), join(dataDir("files"), name));
        for (const suffix of ["-wal", "-shm"]) {
          const copy = join(keep, `doneonce.db${suffix}`);
          if (existsSync(copy) && !existsSync(DB_FILE + suffix)) copyFileSync(copy, DB_FILE + suffix);
        }
      } catch (undo) {
        logError(`restore could not be undone; your previous data is in ${keep}`, undo);
      }
    }
    return false;
  }
}
