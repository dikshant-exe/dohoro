import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { dataDir } from "@/lib/paths";

/** Files you uploaded to use as attachments. Names are matched exactly. */
export function userFile(name: string): string | null {
  if (!name || name !== basename(name) || name.startsWith(".")) return null;
  const path = join(dataDir("files"), name);
  return existsSync(path) && statSync(path).isFile() ? path : null;
}

export function listUserFiles() {
  const dir = dataDir("files");
  return readdirSync(dir)
    .filter((n) => !n.startsWith("."))
    .map((name) => ({ name, bytes: statSync(join(dir, name)).size }));
}

export function saveUserFile(name: string, bytes: Uint8Array) {
  let safe = basename(name.replaceAll("\\", "/")).replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\.+/, "");
  // File systems refuse very long names; keep the extension.
  if (Buffer.byteLength(safe) > 200) {
    const ext = extname(safe).slice(0, 20);
    // The mark keeps two long names that begin alike from replacing one another.
    const mark = createHash("sha256").update(safe).digest("hex").slice(0, 8);
    safe = `${[...safe.slice(0, safe.length - ext.length)].slice(0, 40).join("")}-${mark}${ext}`;
  }
  // Names that Windows cannot hold would also make a backup impossible to restore.
  safe = safe.replace(/[. ]+$/, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe)) safe = `_${safe}`;
  if (!safe) throw new Error("That file has no usable name.");
  // As on Windows and macOS, a new file replaces one whose name differs only by capitals.
  for (const other of readdirSync(dataDir("files"))) {
    if (other !== safe && other.toLowerCase() === safe.toLowerCase()) rmSync(join(dataDir("files"), other), { force: true });
  }
  writeFileSync(join(dataDir("files"), safe), bytes);
  return safe;
}
