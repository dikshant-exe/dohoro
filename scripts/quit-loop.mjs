/**
 * Quits the built desktop app over and over with the Dohoro browser open, and checks every time
 * that website sign-ins were encrypted, the plain folder removed, and the sign-in still there at
 * the next start. Every fourth round kills the whole app instead, and checks that the next start
 * encrypts what was left and keeps the sign-in. Run after `npm run desktop:dist`:
 *   node scripts/quit-loop.mjs <path to the packaged program> [rounds]
 * It uses its own throwaway data folders. Ports 47821 and 9333 must be free.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const program = process.argv[2];
const rounds = Number(process.argv[3] ?? 40);
assert.ok(program && existsSync(program), `Give the path to the packaged program. Not found: ${program}`);
const BASE = "http://127.0.0.1:47821";
const DEBUG = "9333";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = () => fetch(`${BASE}/api/health`).then((r) => r.ok, () => false);
const sealedAt = (file) => (existsSync(file) ? statSync(file).mtimeMs : 0);
const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");

let app;
let output = "";
let profile;
let token;

async function start() {
  for (let i = 0; i < 100 && (await up()); i++) await wait(200);
  assert.equal(await up(), false, "port 47821 is in use");
  const args = [`--user-data-dir=${profile}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])];
  app = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DONEONCE_SMOKE: "", DONEONCE_DEBUG_PORT: DEBUG } });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (d) => (output = (output + d).slice(-4000)));
  for (let i = 0; i < 300; i++) {
    if (await up()) return void (token = read(join(profile, "token.txt")).trim());
    await wait(200);
  }
  throw new Error("The app did not start.");
}

async function api(path, body) {
  const res = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  assert.ok(res.ok, `${path}: ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
}

/** The way a person quits: on Windows the window is closed, elsewhere the app is asked to end. */
function askToQuit() {
  if (process.platform !== "win32") return void app.kill();
  try {
    execFileSync("taskkill", ["/pid", String(app.pid)], { stdio: "ignore" });
  } catch {
    /* no window yet, or none left; asked again shortly */
  }
}

async function quit() {
  const gone = new Promise((r) => (app.exitCode === null && !app.signalCode ? app.once("exit", r) : r()));
  const asked = Date.now();
  askToQuit();
  const again = process.platform === "win32" ? setInterval(askToQuit, 1000) : undefined;
  const closed = await Promise.race([gone.then(() => true), wait(60_000).then(() => false)]);
  clearInterval(again);
  if (!closed) app.kill("SIGKILL");
  app.stdout.destroy();
  app.stderr.destroy();
  assert.ok(closed, "the app did not close within 60 seconds");
  return Date.now() - asked;
}

/** Ends the app and everything it started at once, as a crash or Task Manager would. */
async function forceQuit() {
  const gone = new Promise((r) => (app.exitCode === null && !app.signalCode ? app.once("exit", r) : r()));
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(app.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      /* it reports failure when a child ends before it gets there; "gone" below is what matters */
    }
  } else {
    const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
    const tree = [app.pid];
    for (const pid of tree) tree.push(...rows.filter(([, parent]) => parent === pid).map(([child]) => child));
    for (const pid of tree) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    }
  }
  assert.ok(await Promise.race([gone.then(() => true), wait(45_000).then(() => false)]), "the app survived being killed");
  app.stdout.destroy();
  app.stderr.destroy();
  await wait(1000);
}

/** Looks into the Dohoro browser the way the tests do, to plant and read a made-up sign-in. */
async function cookies(plant) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG}`);
  const context = browser.contexts()[0];
  if (plant) await context.addCookies([{ name: "signin", value: plant, url: "https://signin.example/", expires: Math.floor(Date.now() / 1000) + 3600 }]);
  const found = (await context.cookies("https://signin.example/")).find((c) => c.name === "signin")?.value;
  await browser.close();
  return found;
}

const failures = [];
const times = [];
let expected;
let alsoFine; // planted just before a forced end, so the browser may or may not have saved it
let killed = false;
let forced = 0;
for (let round = 0; round < rounds; round++) {
  // A new computer every fourth round: the first launch of a browser profile is the busiest one.
  if (round % 4 === 0) {
    if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    profile = mkdtempSync(join(tmpdir(), "dohoro-quit-"));
    expected = alsoFine = undefined;
    killed = false;
  }
  const force = round % 4 === 2;
  const data = join(profile, "data");
  const plain = join(data, "browser-profile");
  const dwell = [0, 500, 2000, 6000][round % 4 === 0 ? 2 : Math.floor(Math.random() * 4)];
  try {
    await start();
    if (killed) {
      assert.ok(existsSync(`${plain}.enc`), "the start after a forced end did not encrypt what was left");
      assert.equal(existsSync(plain), false, "a plain copy was left after the start that follows a forced end");
      killed = false;
    }
    if (round % 4 === 0) await api("/api/accept", { agree: true });
    await api("/api/browser", { action: "open", url: BASE });
    if (expected) {
      const found = await cookies();
      assert.ok(found === expected || (alsoFine && found === alsoFine), "the sign-in from before is gone after the restart");
    }
    const value = `made-up-${round}`;
    assert.equal(await cookies(value), value);
    await wait(dwell);
    if (force) {
      alsoFine = value;
      await forceQuit();
      killed = true;
      forced++;
    } else {
      // An encrypted copy is left from the round before, so look for a newer one.
      const before = sealedAt(`${plain}.enc`);
      times.push(await quit());
      expected = value;
      alsoFine = undefined;
      assert.ok(sealedAt(`${plain}.enc`) > before, "no encrypted copy was written on quitting");
      assert.equal(existsSync(plain), false, "a plain copy was left after quitting");
    }
    for (const file of [join(data, "logs", "app.log"), join(profile, "server.log")]) {
      assert.ok(!read(file).includes(token), `${file} holds the access token`);
      assert.ok(!read(file).includes(value), `${file} holds a cookie value`);
    }
  } catch (err) {
    failures.push(round);
    killed = false;
    console.log(`FAIL round ${round} (fresh: ${round % 4 === 0}, open for ${dwell} ms): ${err.message}`);
    console.log(`    data folder: ${existsSync(data) ? readdirSync(data).join(", ") : "(none)"}`);
    if (existsSync(plain)) console.log(`    plain profile holds: ${readdirSync(plain).join(", ")}`);
    console.log(`    app.log:\n${read(join(data, "logs", "app.log")).slice(-3000)}`);
    console.log(`    server.log:\n${read(join(profile, "server.log")).slice(-1500)}`);
    console.log(`    app output:\n${output.slice(-1500)}`);
    if (app && app.exitCode === null && !app.signalCode) await quit().catch(() => {});
    expected = alsoFine = undefined;
  }
  if (round % 10 === 9) console.log(`${round + 1} rounds, ${failures.length} failed`);
}
times.sort((a, b) => a - b);
console.log(`quit times ms: median ${times[times.length >> 1]}, slowest ${times.at(-1)}`);
rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
console.log(`${rounds - failures.length} of ${rounds} rounds left the sign-ins encrypted and working (${forced} of them forced ends)`);
process.exit(failures.length ? 1 : 0);
