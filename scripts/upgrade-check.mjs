/**
 * Installs a released Dohoro on Windows, uses it, installs a newer build over it and checks what
 * survived. Throwaway machines only: it removes any Dohoro and its data first.
 *   node scripts/upgrade-check.mjs <old setup.exe> <new setup.exe>
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";

const [OLD, NEW] = process.argv.slice(2);
assert.equal(process.platform, "win32", "Windows only");
assert.ok(process.env.CI, "This removes Dohoro and its data, so it only runs on a CI machine");
assert.ok(existsSync(OLD) && existsSync(NEW), "Give the old and the new setup program");

const BASE = "http://127.0.0.1:47821";
const KEY = "made-up-ai-key-9f3a";
const SITE = "https://signin.example/";
const userData = join(process.env.APPDATA, "dohoro");
const data = join(userData, "data");
const vaultKey = join(userData, "vault.key");
const localState = join(userData, "Local State");
const sealed = join(data, "browser-profile.enc");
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

// A stand-in AI service: the only way to see that the saved key still unlocks to what was typed.
let received = "";
const ai = createServer((req, res) => {
  received = req.headers.authorization ?? "";
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ choices: [{ message: { content: '{"subject":"a","body":"b"}' } }] }));
});
await new Promise((r) => ai.listen(9455, "127.0.0.1", r));

const installed = () => {
  if (!existsSync(programs)) return;
  return readdirSync(programs).map((d) => join(programs, d, "Dohoro.exe")).find(existsSync);
};
async function install(setup) {
  execFileSync(setup, ["/S"], { stdio: "ignore" });
  await until("the installer to finish", installed);
  await wait(3000);
  const version = execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Item '${installed()}').VersionInfo.ProductVersion`], { encoding: "utf8" }).trim();
  console.log(`    installed ${version}`);
}
async function clean() {
  const exe = installed();
  if (exe) {
    execFileSync(join(exe, "..", "Uninstall Dohoro.exe"), ["/S"], { stdio: "ignore" });
    await until("the uninstaller to finish", () => !installed());
    await wait(3000);
  }
  rmSync(userData, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}

let app;
let token;
async function start() {
  app = spawn(installed(), [], { stdio: "ignore", env: { ...process.env, DONEONCE_SMOKE: "", DONEONCE_DEBUG_PORT: "9333" } });
  await until("the app to start", up);
  token = readFileSync(join(userData, "token.txt"), "utf8").trim();
}
const gone = () => new Promise((r) => (app.exitCode === null && !app.signalCode ? app.once("exit", r) : r()));
async function quit() {
  const ask = () => {
    try {
      execFileSync("taskkill", ["/pid", String(app.pid)], { stdio: "ignore" });
    } catch {
      /* no window yet, or already gone */
    }
  };
  const over = gone();
  ask();
  const again = setInterval(ask, 1000);
  await over;
  clearInterval(again);
  await until("the server to stop", async () => !(await up()));
  await wait(2000);
}
async function forceQuit() {
  const over = gone();
  try {
    execFileSync("taskkill", ["/pid", String(app.pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    /* a child ended first */
  }
  await over;
  await until("the server to stop", async () => !(await up()));
  await wait(2000);
}
async function request(path, body) {
  const res = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
async function api(path, body) {
  const res = await request(path, body);
  assert.ok(res.status < 300, `${path}: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}
const storage = async () => (await api("/api/settings")).storage;
async function keySent() {
  received = "";
  await api("/api/ai", { action: "email", goal: "say hello", columns: [] });
  return received;
}
const storedKey = () => JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).ai.apiKey;
const saveKey = () => api("/api/settings", { ai: { baseUrl: "http://127.0.0.1:9455/v1", model: "m", apiKey: KEY } });

/** Opens the Dohoro browser, plants a sign-in cookie if given one, returns what it holds, and closes it. */
async function signIn(value) {
  await api("/api/browser", { url: BASE });
  const cdp = await chromium.connectOverCDP("http://127.0.0.1:9333");
  const context = cdp.contexts()[0];
  if (value) await context.addCookies([{ name: "signin", value, url: SITE, expires: Math.floor(Date.now() / 1000) + 86_400 }]);
  const found = (await context.cookies(SITE)).find((c) => c.name === "signin")?.value;
  await cdp.close();
  await api("/api/browser", { action: "close" });
  await until("sign-ins to be encrypted", () => !existsSync(join(data, "browser-profile")));
  return found;
}

/** Uses the old version the way a person would, and leaves a saved key, a sign-in, a workflow and a stop list. */
async function setUpOldVersion() {
  await clean();
  await install(OLD);
  await start();
  await quit(); // a clean first run, so that the key is not the thing under test here
  await start();
  assert.equal((await storage()).protected, true);
  await api("/api/accept", { agree: true });
  const example = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8"));
  const workflow = (await api("/api/workflows", example)).workflowIds[0];
  await api("/api/settings", { doNotEmail: "stop@example.com" });
  await saveKey();
  assert.equal(await keySent(), `Bearer ${KEY}`);
  assert.equal(await signIn("from-the-old-version"), "from-the-old-version");
  await quit();
  assert.ok(existsSync(sealed));
  assert.match(storedKey(), /^enc:v1:/);
  return { workflow, vault: readFileSync(vaultKey), key: storedKey() };
}

console.log("--- A. a healthy installation");
let before = await setUpOldVersion();
await install(NEW);
await start();
assert.equal((await storage()).protected, true);
assert.deepEqual(readFileSync(vaultKey), before.vault, "the saved key changed");
assert.equal(storedKey(), before.key);
assert.equal(await keySent(), `Bearer ${KEY}`);
assert.deepEqual((await api("/api/workflows")).workflows.map((w) => w.id), [before.workflow]);
assert.deepEqual((await api("/api/settings")).doNotEmail, ["stop@example.com"]);
assert.equal(await signIn(), "from-the-old-version");
await quit();
done("upgraded: same key, saved AI key, sign-in, workflow and stop list all usable");

// For a build that only stops keys being lost, and so has none of the newer messages checked below.
if (process.env.HEALTHY_ONLY) {
  ai.close();
  process.exit(0);
}

console.log("--- B. the old version loses its key by being force-closed after its first launch");
await clean();
await install(OLD);
await start();
await forceQuit();
await start();
const oldState = await storage();
console.log(`    old version says: ${JSON.stringify(oldState)}`);
assert.equal(oldState.protected, false, "the released version did not lose its key");
done("reproduced with the released installer: the key is lost");
await api("/api/accept", { agree: true });
await saveKey(); // kept readable, as the old version does without a key
await quit();
const lost = readFileSync(vaultKey);
await install(NEW);
await start();
assert.match((await storage()).reason, /cannot read its saved encryption key/);
assert.deepEqual(readFileSync(vaultKey), lost, "an unreadable key was replaced");
assert.equal(await keySent(), `Bearer ${KEY}`);
await quit();
done("upgraded: still unprotected, says why, and nothing was replaced");
renameSync(vaultKey, `${vaultKey}.old`);
await start();
assert.equal((await storage()).protected, true);
assert.equal(await keySent(), `Bearer ${KEY}`);
assert.match(storedKey(), /^enc:v1:/);
assert.equal(await signIn("after-recovery"), "after-recovery");
await quit();
done("recovered by renaming vault.key: protected again, the readable AI key is now locked");

console.log("--- C. locked data whose key has gone");
before = await setUpOldVersion();
const stateFile = readFileSync(localState, "utf8");
const without = JSON.parse(stateFile);
delete without.os_crypt.encrypted_key;
writeFileSync(localState, JSON.stringify(without));
const encrypted = readFileSync(sealed);
await install(NEW);
await start();
assert.match((await storage()).reason, /cannot read its saved encryption key/);
assert.equal((await api("/api/settings")).ai.hasKey, false);
const refused = await request("/api/browser", { url: BASE });
assert.equal(refused.status, 409, JSON.stringify(refused.body));
await api("/api/settings", { doNotEmail: "stop@example.com\nsecond@example.com" }); // saving something else
await quit();
assert.deepEqual(readFileSync(vaultKey), before.vault);
assert.deepEqual(readFileSync(sealed), encrypted, "the encrypted sign-ins were changed");
assert.equal(storedKey(), before.key, "the locked AI key was overwritten");
done("key unreadable: browser refused, and every locked value left exactly as it was");
writeFileSync(localState, stateFile);
await start();
assert.equal((await storage()).protected, true);
assert.equal(await keySent(), `Bearer ${KEY}`);
assert.equal(await signIn(), "from-the-old-version");
await quit();
done("with Electron's key put back, everything opens again");
writeFileSync(localState, JSON.stringify(without));
renameSync(vaultKey, `${vaultKey}.old`);
await start();
assert.equal((await storage()).protected, true);
await saveKey();
assert.equal(await keySent(), `Bearer ${KEY}`);
await api("/api/browser", { action: "forget" });
assert.equal(await signIn("signed-in-again"), "signed-in-again");
assert.deepEqual((await api("/api/workflows")).workflows.map((w) => w.id), [before.workflow]);
await quit();
done("recovery steps for a key that is gone for good: work, and keep the workflow");
ai.close();
