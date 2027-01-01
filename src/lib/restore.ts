import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DB_FILE } from "@/db/path";
import { dataDir } from "@/lib/paths";
import { logError } from "@/lib/log";

// Kept apart from backup.ts on purpose: this runs before the database is opened.
export const pendingDir = () => join(dataDir(), "restore-pending");

export const restorePending = () => existsSync(join(pendingDir(), "doneonce.db"));

/** A backup that was being made when Dohoro stopped leaves a full copy of the database behind. */
export function removeLeftoverCopies() {
  for (const name of readdirSync(dataDir())) {
    // Also an upload that was still being checked: it never became a restore.
    if (/^backup-[0-9a-f-]+\.db$/.test(name) || /^restore-pending\.new/.test(name)) {
      try {
        rmSync(join(dataDir(), name), { recursive: true, force: true });
      } catch (err) {
        logError("leftover copy", err); // held by another program: never stop Dohoro opening over it
      }
    }
  }
}

const SIDE_FILES = ["-journal", "-wal", "-shm"];

/**
 * Run once at start, before the database is opened. Keeps the old data as a copy.
 * The staged restore is copied, never moved, until the database is swapped: if the computer stops
 * part-way, the next start does the whole restore again with nothing missing.
 */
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
    // The safety copy includes SQLite's side files: after a crash it is only complete with them.
    for (const suffix of ["", ...SIDE_FILES]) {
      if (existsSync(DB_FILE + suffix)) copyFileSync(DB_FILE + suffix, join(keep, `doneonce.db${suffix}`));
    }
    for (const name of readdirSync(dataDir("files"))) {
      if (name.startsWith(".")) continue;
      renameSync(join(dataDir("files"), name), join(keep, "files", name));
      moved.push(name);
    }
    // The files go in first: the database is the last thing swapped, so a failure leaves the old one whole.
    for (const name of readdirSync(join(dir, "files"))) {
      added.push(name);
      copyFileSync(join(dir, "files", name), join(dataDir("files"), name));
    }
    // Only now that nothing else can fail: the old database's journal or log, left by a crash, must
    // not be replayed into the new one.
    for (const suffix of SIDE_FILES) rmSync(DB_FILE + suffix, { force: true });
    renameSync(join(dir, "doneonce.db"), DB_FILE);
    replaced = true;
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch (err) {
    logError("restore", err);
    if (!replaced) {
      // Put your own files back. The staged restore stays, to be tried at the next start.
      try {
        for (const name of added) rmSync(join(dataDir("files"), name), { force: true });
        for (const name of moved) renameSync(join(keep, "files", name), join(dataDir("files"), name));
        for (const suffix of SIDE_FILES) {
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
