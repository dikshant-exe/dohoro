import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { openBytes, sealBytes, vaultState } from "@/lib/vault";
import { logError } from "@/lib/log";

/**
 * Keeps website sign-ins (the Dohoro browser's cookies and storage) encrypted on
 * disk while the browser is closed.
 *
 * What this does: when the browser closes, its profile folder is packed, encrypted
 * with the same operating-system-backed key as the saved passwords, and the plain
 * folder is deleted. When the browser opens, it is unpacked again.
 * What it does not do: protect the profile while the browser is open, or after a
 * crash (the plain folder is then still there until the next close or start), or
 * on a computer where no key is available (then nothing is encrypted and the
 * Settings page says so).
 */
const SKIP = new Set(["Cache", "Code Cache", "GPUCache", "GrShaderCache", "ShaderCache", "DawnCache", "Crashpad", "component_crx_cache", "CacheStorage", "BrowserMetrics", ".dohoro-unlocked"]);
const MARK = ".dohoro-unlocked";
const MAX_BYTES = 300 * 1024 * 1024;

const sealedFile = (profile: string) => `${profile}.enc`;

/**
 * Windows refuses to read, rename or delete a file while another program has it open, which antivirus
 * scanners do to files that were just written. It is over in moments, so try again for about 3 seconds.
 */
const PASSING = new Set(["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"]);
function retry<T>(action: () => T): T {
  for (let wait = 50; ; wait *= 2) {
    try {
      return action();
    } catch (err) {
      if (wait > 1600 || !PASSING.has((err as NodeJS.ErrnoException).code ?? "")) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
}

/** Processes the browser started can outlive it for a moment, and Windows keeps their folder until they go. */
const removeFolder = (dir: string) => retry(() => rmSync(dir, { recursive: true, force: true, maxRetries: 2 }));

/** Held open by a browser that is still running, and empty. Nothing is lost without them. */
const isLockFile = (name: string) => name === "lockfile" || name === "LOCK" || name.startsWith("Singleton");
const gone = (err: unknown) => (err as NodeJS.ErrnoException).code === "ENOENT";

/**
 * Every file of the profile. A file that cannot be read stops the whole thing: the plain folder is
 * deleted afterwards, so leaving one out would destroy it.
 */
function walk(root: string, dir: string, out: { rel: string; data: Buffer }[], total: { n: number }) {
  let entries;
  try {
    entries = retry(() => readdirSync(dir, { withFileTypes: true }));
  } catch (err) {
    if (gone(err) && dir !== root) return; // the browser tidied it away
    throw err;
  }
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(root, full, out, total);
    else if (entry.isFile()) {
      let data: Buffer;
      try {
        data = isLockFile(entry.name) ? readFileSync(full) : retry(() => readFileSync(full));
      } catch (err) {
        if (gone(err) || isLockFile(entry.name)) continue;
        throw new Error(`a file is in use or cannot be read: ${relative(root, full)} (${(err as NodeJS.ErrnoException).code})`);
      }
      total.n += data.length;
      if (total.n > MAX_BYTES) throw new Error("profile too large to protect");
      out.push({ rel: relative(root, full).split(sep).join("/"), data });
    }
  }
}

function pack(profile: string): Buffer {
  const files: { rel: string; data: Buffer }[] = [];
  walk(profile, profile, files, { n: 0 });
  const parts: Buffer[] = [];
  for (const f of files) {
    const name = Buffer.from(f.rel, "utf8");
    const head = Buffer.alloc(8);
    head.writeUInt32BE(name.length, 0);
    head.writeUInt32BE(f.data.length, 4);
    parts.push(head, name, f.data);
  }
  return gzipSync(Buffer.concat(parts));
}

function unpack(blob: Buffer, into: string) {
  const raw = gunzipSync(blob);
  const base = resolve(into);
  let at = 0;
  while (at < raw.length) {
    const nameLen = raw.readUInt32BE(at);
    const dataLen = raw.readUInt32BE(at + 4);
    const name = raw.subarray(at + 8, at + 8 + nameLen).toString("utf8");
    const data = raw.subarray(at + 8 + nameLen, at + 8 + nameLen + dataLen);
    at += 8 + nameLen + dataLen;
    const target = resolve(base, name);
    // Never write outside the profile folder, whatever the archive says.
    if (target !== base && !target.startsWith(base + sep)) throw new Error("unsafe path in profile archive");
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
}

/** Written through to the disk, not only to the system's memory: the original is deleted next. */
function writeDurably(file: string, data: Buffer) {
  const fd = openSync(file, "w");
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** The contents of the encrypted copy, or null if it cannot be opened in full with the key there is now. */
function openSealed(profile: string): Buffer | null {
  try {
    const plain = openBytes(readFileSync(sealedFile(profile)));
    if (plain) gunzipSync(plain);
    return plain;
  } catch {
    return null;
  }
}

const hasFiles = (dir: string) => existsSync(dir) && readdirSync(dir).length > 0;

/** Call before opening the browser. Returns false only if an encrypted profile could not be unlocked. */
export function unlockProfile(profile: string): boolean {
  const file = sealedFile(profile);
  if (!existsSync(file)) return true;
  // A folder that was fully unlocked and then survived a crash is newer than the encrypted copy.
  // Keep it; it is sealed on close. A folder without the mark is a half-finished unlock: start over.
  if (hasFiles(profile) && existsSync(join(profile, MARK))) return true;
  const plain = openSealed(profile);
  if (!plain) {
    // The key can be missing for one start only (a locked keyring, a refused keychain prompt), so the
    // encrypted copy stays where it is. "Sign out of all websites" removes it for good.
    logError("profile", "Could not unlock saved website sign-ins (key missing or changed). They were left as they are.");
    return false;
  }
  // Only now that the whole copy is known to open is the half-finished folder thrown away.
  if (hasFiles(profile)) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  try {
    unpack(plain, profile);
    writeFileSync(join(profile, MARK), "");
  } catch (err) {
    logError("profile", `Could not unpack saved website sign-ins: ${(err as Error).message}. The encrypted copy was kept.`);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    return false;
  }
  return true;
}

/** True while an encrypted copy exists that has not been unpacked into the folder. */
export const stillSealed = (profile: string) => existsSync(sealedFile(profile)) && !existsSync(join(profile, MARK));

/** Call after the browser has closed. Encrypts and removes the plain folder when a key exists. */
export function lockProfile(profile: string): "locked" | "no-key" | "empty" | "failed" {
  if (!hasFiles(profile)) return "empty";
  if (!vaultState().protected) return "no-key";
  // An encrypted copy beside a folder without the mark means unpacking was cut off. Sealing that
  // folder would replace every saved sign-in with whatever had been written so far.
  // It is also what is left when a plain copy could not be fully removed after sealing.
  if (existsSync(sealedFile(profile)) && !existsSync(join(profile, MARK))) {
    if (!openSealed(profile)) {
      logError("profile", "A plain sign-in folder was left beside an encrypted copy that cannot be opened. Both were left as they are.");
      return "failed";
    }
    try {
      removeFolder(profile);
      return "empty";
    } catch (err) {
      logError("profile", `Could not remove the rest of the plain sign-in folder: ${(err as Error).message}`);
      return "failed";
    }
  }
  let step = "packing";
  try {
    const sealed = sealBytes(pack(profile));
    if (!sealed) return "no-key";
    const file = sealedFile(profile);
    // Prove the encrypted copy can be read back before the plain one is deleted.
    const back = openBytes(sealed);
    if (!back) throw new Error("could not verify the encrypted copy");
    gunzipSync(back);
    step = "writing";
    retry(() => writeDurably(`${file}.tmp`, sealed));
    if (!retry(() => readFileSync(`${file}.tmp`)).equals(sealed)) throw new Error("could not verify the encrypted copy on disk");
    step = "renaming";
    retry(() => renameSync(`${file}.tmp`, file));
    step = "removing the plain copy";
    // The mark goes first: if only part of the folder can be removed, what remains is never trusted.
    retry(() => rmSync(join(profile, MARK), { force: true }));
    removeFolder(profile);
    return "locked";
  } catch (err) {
    logError("profile", `Could not encrypt website sign-ins (${step}): ${(err as Error).message}`);
    return "failed";
  }
}

/** Forget every website sign-in, plain or encrypted. */
export function forgetProfile(profile: string) {
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  rmSync(sealedFile(profile), { force: true });
  rmSync(`${sealedFile(profile)}.unreadable`, { force: true });
}

/** True when sign-ins exist only in encrypted form (for the Settings page). */
export const profileState = (profile: string): "none" | "encrypted" | "plain" =>
  hasFiles(profile) ? "plain" : existsSync(sealedFile(profile)) ? "encrypted" : "none";


const held = (profile: string) =>
  ["SingletonLock", "lockfile"].some((n) => {
    try {
      lstatSync(join(profile, n));
      return true;
    } catch {
      return false;
    }
  });

/**
 * Chromium keeps writing for a moment after it reports "closed". Wait until it has
 * let go of the profile (up to 15 seconds) before encrypting, or the folder would be
 * recreated half-empty. If it never lets go, leave the files alone; the next start locks them.
 */
export const RELEASE_WAIT_MS = 15_000;

export async function lockProfileWhenClosed(profile: string): Promise<ReturnType<typeof lockProfile> | "busy"> {
  const started = Date.now();
  for (let i = 0; i < RELEASE_WAIT_MS / 250; i++) {
    if (!held(profile)) {
      // Said in the log so that a slow shutdown can be recognised later.
      if (i > 20) logError("profile", `The browser took ${Math.round((Date.now() - started) / 1000)} s to release its files.`);
      await new Promise((r) => setTimeout(r, 300));
      return lockProfile(profile);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  logError("profile", "The browser did not release its files in time. Sign-ins stay as they are until the next start.");
  return "busy";
}
