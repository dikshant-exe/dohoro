import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Keeps saved passwords and keys unreadable on disk.
 *
 * The desktop app makes a random key and locks it with the operating system's
 * own store (Windows, macOS Keychain, Linux Secret Service). It hands the key to
 * this server. Without it (running from the code, or no keychain on this
 * computer), nothing is encrypted and the app says so.
 */
const PREFIX = "enc:v1:";

function key(): Buffer | null {
  const raw = process.env.DONEONCE_KEY;
  if (!raw) return null;
  const k = Buffer.from(raw, "base64");
  return k.length === 32 ? k : null;
}

const UNREADABLE =
  "Dohoro cannot read its saved encryption key, so your saved passwords, keys and website sign-ins cannot be unlocked, and anything you save now is not encrypted. Nothing has been deleted. Restart your computer and open Dohoro again. If this message stays: use Help, Open data folder, quit Dohoro, rename the file vault.key to vault.key.old, open Dohoro, enter your email password and AI key again, then use Sign out of all websites and sign in again.";

/** "protected" = encrypted with the OS-backed key. Otherwise says why not. */
export function vaultState(): { protected: boolean; reason: string } {
  if (key()) return { protected: true, reason: "" };
  if (process.env.DONEONCE_KEY_STATE === "unreadable") {
    return { protected: false, reason: UNREADABLE };
  }
  if (process.env.DONEONCE_KEY_STATE === "unavailable") {
    return { protected: false, reason: "Your operating system has no secure password store available, so passwords are kept in a private file, not encrypted." };
  }
  return { protected: false, reason: "Passwords are kept in a private file, not encrypted. The desktop app protects them with your operating system's keychain." };
}

export const isSealed = (text: string) => text.startsWith(PREFIX);

export function seal(text: string): string {
  const k = key();
  if (!k || !text || isSealed(text)) return text;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return `${PREFIX}${[iv, cipher.getAuthTag(), body].map((b) => b.toString("base64")).join(".")}`;
}

/** Returns "" when it cannot be unlocked here (another computer, or the key was reset). */
export function open(text: string): string {
  if (!isSealed(text)) return text;
  const k = key();
  if (!k) return "";
  try {
    const [iv, tag, body] = text.slice(PREFIX.length).split(".").map((p) => Buffer.from(p, "base64"));
    if (iv?.length !== 12 || tag?.length !== 16 || !body) return "";
    const decipher = createDecipheriv("aes-256-gcm", k, iv!);
    decipher.setAuthTag(tag!);
    return Buffer.concat([decipher.update(body!), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

const BIN = Buffer.from("DHV1");

/** Same cipher for files: "DHV1" + iv + tag + ciphertext. Returns null without a key. */
export function sealBytes(data: Buffer): Buffer | null {
  const k = key();
  if (!k) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([BIN, iv, cipher.getAuthTag(), body]);
}

/** Returns null if the key is missing or the file was changed or came from another key. */
export function openBytes(data: Buffer): Buffer | null {
  const k = key();
  if (!k || data.length < 32 || !data.subarray(0, 4).equals(BIN)) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", k, data.subarray(4, 16));
    decipher.setAuthTag(data.subarray(16, 32));
    return Buffer.concat([decipher.update(data.subarray(32)), decipher.final()]);
  } catch {
    return null;
  }
}
