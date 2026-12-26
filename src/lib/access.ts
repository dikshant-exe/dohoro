import { createHash, randomBytes } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "@/lib/paths";

/**
 * Who may talk to this Dohoro. Listening only on this computer is not enough: every
 * account and program on it can reach the port, so every request needs a secret.
 *
 * The desktop app passes its own token. Run from source, one is made on first start
 * and kept in a file only your account can read.
 */
export const tokenFile = () => join(dataDir(), "access-token");

let cached = "";
export function accessToken(): string {
  if (process.env.DONEONCE_TOKEN) return process.env.DONEONCE_TOKEN;
  if (cached) return cached;
  const file = tokenFile();
  try {
    writeFileSync(file, randomBytes(24).toString("hex"), { mode: 0o600, flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  try {
    // A folder or file made earlier, or copied here, may be readable by others.
    chmodSync(dataDir(), 0o700);
    chmodSync(file, 0o600);
  } catch {
    /* Windows keeps its own permissions */
  }
  return (cached = readFileSync(file, "utf8").trim());
}

// Plain hashes on purpose: /api/health answers any challenge with an HMAC of the token,
// so a key derived that way could be asked for.
const derive = (purpose: string) => createHash("sha256").update(`${purpose}\0${accessToken()}`).digest("hex");

/** What the signed-in browser holds, instead of the token itself. */
export const sessionValue = () => derive("session");

/** What the automation browser carries. It opens the sample portal and nothing else. */
export const runnerValue = () => derive("runner");

/** Cookies ignore the port, so the name carries it: two copies do not sign each other out. */
export const sessionCookie = (port: string) => `dohoro_session_${port || "app"}`;
