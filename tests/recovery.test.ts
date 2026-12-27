/**
 * The computer stops in the middle of a list run, and later you restore a backup. Each is done the
 * way it happens: the server is really killed and really started again. Starts its own server on 3100.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { SAMPLE_CSV } from "../src/lib/portal/data";

const BASE = "http://127.0.0.1:3100";
const data = mkdtempSync(join(tmpdir(), "recovery-"));
const headers = { authorization: "Bearer test-token" };
let server: ChildProcess | undefined;

async function start(token = "test-token") {
  assert.equal(await fetch(`${BASE}/api/health`).then(() => true, () => false), false, "port 3100 is already in use");
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3100", "-H", "127.0.0.1"], {
    stdio: "ignore",
    env: { ...process.env, DONEONCE_TOKEN: token, DONEONCE_ACCEPTED: "1", DONEONCE_DATA: data, DONEONCE_DB: "", DONEONCE_HEADLESS: "1", DONEONCE_BROWSER: process.env.DONEONCE_TEST_BROWSER ?? "chromium" },
  });
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    await wait(200);
  }
  throw new Error("The server did not start.");
}

async function kill(signal: NodeJS.Signals) {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const gone = new Promise((r) => server!.once("exit", r));
  server.kill(signal);
  await gone;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const api = async (path: string, body?: unknown, auth: Record<string, string> = headers) => {
  const res = await fetch(BASE + path, body === undefined ? { headers: auth } : { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as any };
};
const count = (items: any[], status: string) => items.filter((i) => i.status === status).length;

async function until(id: string, done: (state: any) => boolean) {
  for (let i = 0; i < 600; i++) {
    const state = (await api(`/api/runs/${id}`)).json;
    if (done(state)) return state;
    await wait(200);
  }
  throw new Error("The run did not get there.");
}

after(async () => {
  await kill("SIGKILL");
  rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("recovery", { timeout: 400_000 }, () => {
  let workflowId = "";
  let runId = "";
  let session: Record<string, string> = {};

  it("finishes a list run after the server is killed part-way, without preparing anything twice", async () => {
    await start();
    const signIn = await fetch(`${BASE}/?key=test-token`, { redirect: "manual" });
    session = { cookie: signIn.headers.get("set-cookie")!.split(";")[0]! };
    const pkg = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
    workflowId = (await api("/api/workflows", pkg)).json.workflowIds[0];
    await api(`/api/workflows/${workflowId}/actions`, { action: "confirm-review" });
    const pre = await api("/api/preflight", { workflowId, csv: SAMPLE_CSV });
    runId = (await api("/api/runs", { workflowId, mode: "batch", csv: SAMPLE_CSV, mapping: pre.json.mapping, start: true })).json.runId;
    const before = await until(runId, (s) => count(s.items, "awaiting-review") >= 1 && count(s.items, "running") === 1);
    const rows = before.items.length - count(before.items, "blocked");
    assert.ok(count(before.items, "pending") >= 1, "rows are still waiting");

    await kill("SIGKILL");
    await start();
    const stopped = (await api(`/api/runs/${runId}`)).json;
    assert.equal(stopped.run.status, "interrupted");
    assert.equal(count(stopped.items, "running"), 0);
    assert.equal((await api("/api/settings", undefined, session)).status, 200, "still signed in after a restart");

    assert.equal((await api(`/api/runs/${runId}/control`, { action: "resume" })).status, 200);
    const end = await until(runId, (s) => !["queued", "running", "interrupted"].includes(s.run.status));
    assert.equal(end.run.status, "awaiting-review", JSON.stringify(end.run));
    assert.equal(count(end.items, "awaiting-review"), rows, JSON.stringify(end.items));
    const drafts = end.reviews.filter((r: any) => r.status === "pending");
    assert.equal(drafts.length, rows, "one draft to review for each row");
    assert.equal(new Set(drafts.map((r: any) => r.batchItemId)).size, rows);
    const saved = (await api("/api/mailbox")).json.messages;
    assert.equal(saved.length, rows, `the sample mailbox holds one draft per row: ${saved.map((m: any) => m.to).join(", ")}`);
  });

  it("restores a backup at the next start and keeps what was there before", async () => {
    const backup = await (await fetch(`${BASE}/api/backup`, { headers })).arrayBuffer();
    const other = JSON.parse(readFileSync("examples/read-client.dohoro.json", "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
    assert.equal((await api("/api/workflows", other)).status, 200);
    assert.equal((await api("/api/workflows")).json.workflows.length, 2);

    const staged = await fetch(`${BASE}/api/backup`, { method: "POST", headers, body: backup });
    assert.equal(staged.status, 200, await staged.clone().text());
    assert.equal((await api("/api/workflows")).json.workflows.length, 2, "nothing changes until restart");

    await kill("SIGTERM");
    await start();
    assert.deepEqual((await api("/api/workflows")).json.workflows.map((w: any) => w.id), [workflowId]);
    const restored = (await api(`/api/runs/${runId}`)).json;
    assert.equal(restored.run.status, "awaiting-review");
    assert.ok(restored.reviews.length > 0 && restored.reviews.every((r: any) => r.status === "pending"), "everything needs approval again");
    assert.equal(readdirSync(data).filter((n) => n.startsWith("before-restore-")).length, 1);
    assert.equal((await api("/api/settings", undefined, session)).status, 200, "a restore does not sign you out");
  });

  it("restores a backup larger than 50 MB, sent to the running server", async () => {
    const big = Array.from({ length: 4 }, (_, i) => join(data, "files", `large-${i}.bin`));
    for (const file of big) writeFileSync(file, randomBytes(14 * 1024 * 1024)); // random, so it does not compress
    const backup = await (await fetch(`${BASE}/api/backup`, { headers })).arrayBuffer();
    assert.ok(backup.byteLength > 55 * 1024 * 1024, `${backup.byteLength}`);
    const staged = await fetch(`${BASE}/api/backup`, { method: "POST", headers, body: backup });
    assert.equal(staged.status, 200, await staged.clone().text());
    assert.equal((await staged.json()).files, 4);
    for (const file of big) rmSync(file);
    rmSync(join(data, "restore-pending"), { recursive: true, force: true });
  });

  it("deleting the access-token file and restarting signs every browser and script out", async () => {
    await kill("SIGTERM");
    await start(""); // no token given, as when run from source: one is kept in the data folder
    const file = join(data, "access-token");
    const signIn = async (key: string) => (await fetch(`${BASE}/?key=${key}`, { redirect: "manual" })).headers.get("set-cookie")?.split(";")[0] ?? "";
    await fetch(`${BASE}/api/settings`); // the first request that needs the key creates it
    const oldKey = readFileSync(file, "utf8").trim();
    const cookie = await signIn(oldKey);
    assert.equal((await api("/api/settings", undefined, { cookie })).status, 200);

    await kill("SIGTERM");
    rmSync(file);
    await start("");
    assert.equal((await api("/api/settings", undefined, { cookie })).status, 401, "the old session is refused");
    assert.equal((await api("/api/settings", undefined, { authorization: `Bearer ${oldKey}` })).status, 401, "the old key is refused");
    assert.notEqual(readFileSync(file, "utf8").trim(), oldKey);
  });

  it("says which file is wrong when the database cannot be opened, and leaves it alone", async () => {
    await kill("SIGTERM");
    const file = join(data, "doneonce.db");
    const damaged = Buffer.alloc(8192, 7);
    writeFileSync(file, damaged);
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3100", "-H", "127.0.0.1"], {
      stdio: "ignore",
      env: { ...process.env, DONEONCE_TOKEN: "test-token", DONEONCE_DATA: data, DONEONCE_DB: "" },
    });
    const note = join(data, "startup-error.txt");
    for (let i = 0; i < 150 && !existsSync(note); i++) {
      await fetch(`${BASE}/api/health`).catch(() => undefined); // the first request is what starts the app
      await wait(200);
    }
    assert.match(readFileSync(note, "utf8"), /could not open its database[\s\S]*doneonce\.db[\s\S]*restore your latest backup/);
    assert.ok(readFileSync(file).equals(damaged), "the file was not touched");
  });
});
