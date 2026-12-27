/** Runs every test. Each end-to-end file gets a fresh server and an empty data folder. */
import { execSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const run = (cmd, env) => execSync(cmd, { stdio: "inherit", env: { ...process.env, ...env } });

// CI repeats a few journeys with branded Chrome and Edge: DONEONCE_TEST_BROWSER, DONEONCE_TEST_FILES.
const only = process.env.DONEONCE_TEST_FILES?.split(",");
run(only ? "npm run build" : "npm run typecheck && npm run lint && npm test && npm run build");

const all = ["e2e", "site", "email", "mcp", "errors", "safety", "hostile", "downloads", "runner", "engine", "a11y", "ui", "schedule", "extension", "netfence", "approvals", "repair", "recovery", "fuzz"];
// These start and stop their own server.
const ownServer = new Set(["recovery"]);
for (const file of only ?? all) {
  const env = {
    DONEONCE_TOKEN: "test-token",
    DONEONCE_ACCEPTED: "1", // the first-run agreement has its own test
    DONEONCE_DATA: mkdtempSync(join(tmpdir(), "doneonce-")),
    DONEONCE_DEBUG_PORT: "9333",
    DONEONCE_HEADLESS: "1",
    DONEONCE_BROWSER: process.env.DONEONCE_TEST_BROWSER ?? "chromium",
  };
  if (ownServer.has(file)) {
    run(`npx tsx --test --test-concurrency=1 tests/${file}.test.ts`, env);
    continue;
  }
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3100", "-H", "127.0.0.1"], {
    stdio: "ignore",
    env: { ...process.env, ...env },
  });
  try {
    for (let i = 0; ; i++) {
      if (await fetch("http://127.0.0.1:3100/api/health").then((r) => r.ok, () => false)) break;
      if (i > 100) throw new Error("The test server did not start.");
      await new Promise((r) => setTimeout(r, 200));
    }
    run(`npx tsx --test --test-concurrency=1 tests/${file}.test.ts`, env);
  } finally {
    server.kill();
    await new Promise((r) => server.once("exit", r));
  }
}
