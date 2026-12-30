/**
 * Uses the built desktop app the way a person would on a new computer: first start, a list run in
 * a real browser, a backup, a restore, and a second start. Run after `npm run desktop:dist`.
 *   node scripts/packaged-journey.mjs <path to the packaged program>
 * It uses its own empty data folder and leaves yours alone. Port 47821 must be free.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const program = process.argv[2];
assert.ok(program && existsSync(program), `Give the path to the packaged program. Not found: ${program}`);
const BASE = "http://127.0.0.1:47821";
const profile = mkdtempSync(join(tmpdir(), "dohoro-journey-"));
const data = join(profile, "data");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = () => fetch(`${BASE}/api/health`).then((r) => r.ok, () => false);

let app;
let output = "";
async function start() {
  assert.equal(await up(), false, "port 47821 is already in use: close Dohoro first");
  // CI runs the unpacked folder, whose sandbox helper is not set up there; as root it cannot run at all.
  const args = [`--user-data-dir=${profile}`, ...(process.platform === "linux" && (process.getuid?.() === 0 || process.env.CI) ? ["--no-sandbox"] : [])];
  app = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DONEONCE_SMOKE: "" } });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (d) => (output = (output + d).slice(-4000)));
  for (let i = 0; i < 300; i++) {
    if (await up()) return readFileSync(join(profile, "token.txt"), "utf8").trim();
    await wait(200);
  }
  throw new Error("The app did not start.");
}
/** Asks the app to quit the way a person would. On Windows `kill` ends it dead, so its window is closed instead. */
function askToQuit() {
  if (process.platform !== "win32") return void app.kill();
  try {
    execFileSync("taskkill", ["/pid", String(app.pid)], { stdio: "ignore" });
  } catch {
    // No window to close yet; asked again shortly.
  }
}
async function stop({ properly = false } = {}) {
  if (app && app.exitCode === null && !app.signalCode) {
    const gone = new Promise((r) => app.once("exit", r));
    let asking;
    if (properly) {
      askToQuit();
      if (process.platform === "win32") asking = setInterval(askToQuit, 1000);
    } else app.kill();
    const closed = await Promise.race([gone.then(() => true), wait(60_000).then(() => false)]);
    clearInterval(asking);
    if (!closed) {
      app.kill("SIGKILL");
      await gone;
      throw new Error("The app did not close when asked to.");
    }
  }
  // Helper processes can hold these open after the app has gone.
  app?.stdout.destroy();
  app?.stderr.destroy();
  for (let i = 0; i < 100 && (await up()); i++) await wait(200);
  assert.equal(await up(), false, "the server kept running after the app was closed");
}

/** Every process of this test's app (not Windows). */
function running() {
  return execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(`--user-data-dir=${profile}`))
    .map((line) => ({ pid: Number.parseInt(line, 10), command: line.trim().slice(0, 200) }));
}

let token = "";
const api = async (path, body) => {
  const res = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  assert.ok(res.ok, `${path}: ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};
const example = (name) => JSON.parse(readFileSync(`examples/${name}.dohoro.json`, "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
const done = (step) => console.log(`ok  ${step}`);

try {
  token = await start();
  assert.equal((await fetch(`${BASE}/api/settings`)).status, 401);
  assert.deepEqual((await api("/api/workflows")).workflows, []);
  done("first start: empty, and closed to anyone without the token");

  await api("/api/accept", { agree: true });
  const id = (await api("/api/workflows", example("invoice-email"))).workflowIds[0];
  await api(`/api/workflows/${id}/actions`, { action: "confirm-review" });
  const csv = "client_name,contact_email,invoice_number\nAurora Bakery,billing@aurorabakery.example,INV-1041\nBlue Ridge Studio,hello@blueridge.example,INV-1042\n";
  const pre = await api("/api/preflight", { workflowId: id, csv });
  const run = (await api("/api/runs", { workflowId: id, mode: "batch", csv, mapping: pre.mapping, start: true })).runId;
  let state;
  for (let i = 0; i < 600; i++) {
    state = await api(`/api/runs/${run}`);
    if (!["queued", "running"].includes(state.run.status)) break;
    await wait(300);
  }
  assert.equal(state.run.status, "awaiting-review", JSON.stringify(state.run) + JSON.stringify(state.items));
  assert.equal(state.reviews.length, 2);
  done("a two-row run in a real browser left two drafts to review");

  const backup = await (await fetch(`${BASE}/api/backup`, { headers: { authorization: `Bearer ${token}` } })).arrayBuffer();
  await api("/api/workflows", example("read-client"));
  const staged = await fetch(`${BASE}/api/backup`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: backup });
  assert.equal(staged.status, 200, await staged.text());
  done("backup downloaded and accepted for restore");

  await stop();
  const first = token;
  token = await start();
  assert.equal(token, first, "the access token must not change");
  assert.deepEqual((await api("/api/workflows")).workflows.map((w) => w.id), [id]);
  assert.equal((await api(`/api/runs/${run}`)).run.status, "awaiting-review");
  assert.equal(readdirSync(data).filter((n) => n.startsWith("before-restore-")).length, 1);
  done("second start: the restore was applied and the earlier data kept aside");
  await stop();

  // Quitting with the Dohoro browser open has to close it properly and encrypt the sign-ins.
  await start();
  await api("/api/browser", { url: BASE });
  console.log(`    saved-password storage: ${JSON.stringify((await api("/api/settings")).storage)}`);
  await wait(2000);
  const asked = Date.now();
  await stop({ properly: true });
  const plain = join(data, "browser-profile");
  // If the check below fails, this says why. It is a throwaway profile, and the log hides secrets.
  if (!existsSync(`${plain}.enc`)) {
    console.log(`    quitting took ${Date.now() - asked} ms; data folder: ${readdirSync(data).join(", ")}`);
    for (const log of [join(data, "logs", "app.log"), join(profile, "server.log")]) {
      console.log(`    --- ${log}\n${existsSync(log) ? readFileSync(log, "utf8").slice(-3000) : "(no such file)"}`);
    }
  }
  if (existsSync(`${plain}.enc`)) {
    assert.equal(existsSync(plain), false, "sign-ins were left unencrypted after quitting");
    done("quit with the browser open: sign-ins encrypted, no plain copy left");
  } else {
    // No keychain here, so nothing is encrypted. A browser that was cut off leaves its lock behind (not on Windows).
    assert.ok(process.platform !== "win32", "Windows always has a key store, so the sign-ins must be encrypted");
    assert.equal(readdirSync(plain).includes("SingletonLock"), false, "the browser was cut off: not closed, and sign-ins not encrypted");
    done("quit with the browser open: browser closed properly (no keychain, so not encrypted)");
  }

  // Opened again while it is still closing: it has to start once the old one has gone, not vanish.
  if (process.platform !== "win32") {
    await start();
    await api("/api/browser", { url: BASE });
    const first = app;
    const gone = new Promise((r) => first.once("exit", r));
    first.kill();
    await wait(30);
    const second = spawn(program, [`--user-data-dir=${profile}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])], { stdio: "ignore", env: { ...process.env, DONEONCE_SMOKE: "" } });
    await gone;
    try {
      await wait(8000);
      assert.equal(await up(), true, "Dohoro opened while closing did not start");
      done("opened again while closing: it started afresh");
    } finally {
      // The relaunched copy is not our child. Only its main process is asked to quit: signalling the
      // server too would look like a crash, and leave an error box open holding the single-instance lock.
      for (const p of running()) if (!p.command.includes("--type=")) process.kill(p.pid, "SIGTERM");
      for (let i = 0; i < 150 && running().length; i++) await wait(200);
      const left = running();
      for (const p of left) process.kill(p.pid, "SIGKILL");
      assert.deepEqual(left.map((p) => p.command), [], "processes were left after quitting the relaunched app");
    }
    first.stdout.destroy();
    first.stderr.destroy();
  }

  // Closed the moment the server answers, while the window is still being made.
  for (let i = 0; i < 3; i++) {
    await start();
    await stop();
  }
  done("closing while it is still starting leaves nothing running");
} catch (err) {
  console.error(output);
  const log = join(profile, "server.log");
  if (existsSync(log)) console.error(readFileSync(log, "utf8").slice(-4000));
  throw err;
} finally {
  await stop().catch(() => {});
  await wait(1000);
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}

