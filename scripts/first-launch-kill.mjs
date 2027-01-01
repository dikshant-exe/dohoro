/**
 * Ends the app by force moments after its very first launch, then checks that the next launch can
 * still read the key that protects saved passwords and sign-ins. Run after `npm run desktop:dist`:
 *   node scripts/first-launch-kill.mjs <path to the packaged program>
 * It uses its own throwaway data folders. Port 47821 must be free.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const program = process.argv[2];
assert.ok(program && existsSync(program), `Give the path to the packaged program. Not found: ${program}`);
const BASE = "http://127.0.0.1:47821";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = () => fetch(`${BASE}/api/health`).then((r) => r.ok, () => false);

let app;
let profile;
async function start({ waitForIt = true } = {}) {
  const args = [`--user-data-dir=${profile}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])];
  app = spawn(program, args, { stdio: "ignore", env: { ...process.env, DONEONCE_SMOKE: "" } });
  if (!waitForIt) return;
  for (let i = 0; i < 300; i++) {
    if (await up()) return;
    await wait(200);
  }
  throw new Error("The app did not start.");
}
/** As Task Manager or a power cut would: nothing gets the chance to save anything. */
async function kill() {
  const gone = new Promise((r) => (app.exitCode === null && !app.signalCode ? app.once("exit", r) : r()));
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(app.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      /* a child ended first */
    }
  } else app.kill("SIGKILL");
  await gone;
  for (let i = 0; i < 100 && (await up()); i++) await wait(200);
  assert.equal(await up(), false, "the server outlived the app");
}
const savedByElectron = () => {
  try {
    return Boolean(JSON.parse(readFileSync(join(profile, "Local State"), "utf8")).os_crypt?.encrypted_key);
  } catch {
    return false;
  }
};

let failed = 0;
// A negative delay ends it that long after launching, while it is still starting.
const delays = [-1000, -3000, 0, 0, 0, 1000, 3000, 6000];
for (const [round, delay] of delays.entries()) {
  profile = mkdtempSync(join(tmpdir(), "dohoro-first-"));
  await start({ waitForIt: delay >= 0 });
  await wait(Math.abs(delay));
  await kill();
  const saved = savedByElectron();
  await start();
  const token = readFileSync(join(profile, "token.txt"), "utf8").trim();
  const settings = await (await fetch(`${BASE}/api/settings`, { headers: { authorization: `Bearer ${token}` } })).json();
  await kill();
  const ok = settings.storage.protected === true;
  if (!ok) failed++;
  console.log(`round ${round}: killed ${Math.abs(delay)} ms after ${delay < 0 ? "launch" : "it was ready"}; Electron's own key on disk: ${saved}; protected at next start: ${ok}`);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    /* a process still going; the folder is a throwaway in the temporary directory */
  }
}
console.log(`${delays.length - failed} of ${delays.length} first launches kept the key`);
process.exit(failed ? 1 : 0);
