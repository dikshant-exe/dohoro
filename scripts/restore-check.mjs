/**
 * Installs a Dohoro setup program on Windows and restores a backup in the installed app.
 * Throwaway CI machines only: it removes any Dohoro and its data first.
 *   node scripts/restore-check.mjs <setup.exe> [--expect-refused]
 * --expect-refused is the control for a release that cannot restore: the upload must fail and change nothing.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const [SETUP, mode] = process.argv.slice(2);
assert.equal(process.platform, "win32", "Windows only");
assert.ok(process.env.CI, "This removes Dohoro and its data, so it only runs on a CI machine");
assert.ok(existsSync(SETUP), "Give the setup program");

const BASE = "http://127.0.0.1:47821";
const userData = join(process.env.APPDATA, "dohoro");
const data = join(userData, "data");
const programs = join(process.env.LOCALAPPDATA, "Programs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = () => fetch(`${BASE}/api/health`).then((r) => r.ok, () => false);
const done = (step) => console.log(`ok  ${step}`);
async function until(what, check) {
  for (let i = 0; i < 600; i++) {
    if (await check()) return;
    await wait(200);
  }
  throw new Error(`Timed out: ${what}`);
}
const installed = () => {
  if (!existsSync(programs)) return;
  return readdirSync(programs).map((d) => join(programs, d, "Dohoro.exe")).find(existsSync);
};

const old = installed();
if (old) {
  execFileSync(join(old, "..", "Uninstall Dohoro.exe"), ["/S"], { stdio: "ignore" });
  await until("the uninstaller to finish", () => !installed());
  await wait(3000);
}
rmSync(userData, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
execFileSync(SETUP, ["/S"], { stdio: "ignore" });
await until("the installer to finish", installed);
await wait(3000);

let app;
let token;
async function start() {
  app = spawn(installed(), [], { stdio: "ignore", env: { ...process.env, DONEONCE_SMOKE: "" } });
  await until("the app to start", up);
  token = readFileSync(join(userData, "token.txt"), "utf8").trim();
}
async function quit() {
  const over = new Promise((r) => (app.exitCode === null && !app.signalCode ? app.once("exit", r) : r()));
  const ask = () => {
    try {
      execFileSync("taskkill", ["/pid", String(app.pid)], { stdio: "ignore" });
    } catch {
      /* no window yet, or already gone */
    }
  };
  ask();
  const again = setInterval(ask, 1000);
  await over;
  clearInterval(again);
  await until("the server to stop", async () => !(await up()));
  await wait(2000);
}
const call = (path, init = {}) => fetch(BASE + path, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });
async function api(path, body) {
  const res = await call(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  assert.ok(res.ok, `${path}: ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
}
async function upload(name, content) {
  const form = new FormData();
  form.append("file", new Blob([content]), name);
  const res = await call("/api/files", { method: "POST", body: form });
  assert.ok(res.ok, `upload: ${res.status} ${await res.text()}`);
}
const workflows = async () => (await api("/api/workflows")).workflows.map((w) => w.id).sort();
const files = async () => (await api("/api/files")).files.map((f) => f.name).sort();
const settings = () => readFileSync(join(data, "settings.json"), "utf8");
const folders = (prefix) => readdirSync(data).filter((n) => n.startsWith(prefix)).sort();

await start();
await api("/api/accept", { agree: true });
const example = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8"));
await api("/api/workflows", example);
await upload("before.txt", "kept in the backup");
await api("/api/settings", { doNotEmail: "stop@example.com" });
await api("/api/settings", { ai: { baseUrl: "http://127.0.0.1:9455/v1", model: "m", apiKey: "made-up-key" } });
const backedUp = { workflows: await workflows(), files: await files() };

const download = await call("/api/backup");
assert.ok(download.ok, `backup: ${download.status}`);
const backup = Buffer.from(await download.arrayBuffer());
assert.equal(backup.subarray(0, 5).toString(), "DHBK1");
assert.deepEqual(folders("backup-"), [], "making a backup leaves no copy of the database");
done("backup made");

await api("/api/workflows", example);
await upload("after.txt", "added after the backup");
const later = { workflows: await workflows(), files: await files() };
assert.equal(later.workflows.length, backedUp.workflows.length + 1);
const kept = settings();
const restore = () => call("/api/backup", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: backup });

const first = await restore();
const answer = await first.json();
if (mode === "--expect-refused") {
  assert.equal(first.status, 422, `expected the restore to fail: ${JSON.stringify(answer)}`);
  console.log(`    refused: ${answer.error}`);
  await quit();
  await start();
  assert.deepEqual({ workflows: await workflows(), files: await files() }, later);
  await quit();
  done("control: this release cannot restore, and its data is unchanged");
  process.exit(0);
}
assert.equal(first.status, 200, JSON.stringify(answer));
// A second upload replaces the waiting one.
assert.equal((await restore()).status, 200);
assert.deepEqual(folders("restore-pending"), ["restore-pending"]);
const refused = await call("/api/backup", { method: "POST", body: Buffer.from("not a backup") });
assert.equal(refused.status, 422);
assert.deepEqual(folders("restore-pending"), ["restore-pending"], "a bad upload keeps the waiting restore");
assert.deepEqual({ workflows: await workflows(), files: await files() }, later, "nothing changes until restart");
done("restore accepted, replaced and waiting");

await quit();
await start();
assert.deepEqual({ workflows: await workflows(), files: await files() }, backedUp);
assert.equal(settings(), kept, "settings and saved key are not part of a restore");
assert.deepEqual(folders("restore-pending"), []);
const [copy] = folders("before-restore-");
assert.ok(copy, "a copy of the replaced data");
assert.ok(existsSync(join(data, copy, "doneonce.db")));
assert.ok(existsSync(join(data, copy, "files", "after.txt")));
done("restored at the next start; the replaced data is kept");
await quit();
await start();
assert.deepEqual({ workflows: await workflows(), files: await files() }, backedUp);
assert.equal(folders("before-restore-").length, 1, "applied once only");
await quit();
done("still restored after another restart");
