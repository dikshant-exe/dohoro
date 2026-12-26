/**
 * Loads the unpacked extension in Chromium and records a demonstration with it.
 * Needs a running server: E2E_BASE_URL (default http://127.0.0.1:3100) started
 * with the same DONEONCE_TOKEN.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100";
const headers = { "content-type": "application/json", authorization: `Bearer ${process.env.DONEONCE_TOKEN ?? "test-token"}` };
const post = async (path: string, body: unknown) => (await fetch(BASE + path, { method: "POST", headers, body: JSON.stringify(body) })).json();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the extension records a task, once per action, and masks nothing it should keep", { timeout: 90_000 }, async () => {
  const rec = await post("/api/recordings", { title: "extension", startUrl: `${BASE}/portal` });
  const profile = await mkdtemp(join(tmpdir(), "donce-ext-"));
  const extension = resolve("extension");
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--no-sandbox"],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`${BASE}/?key=test-token`);
    await page.goto(`${BASE}/portal`);
    await worker.evaluate(async ([server, code]) => {
      const g = globalThis as any;
      const [tab] = await g.chrome.tabs.query({ active: true, currentWindow: true });
      await g.donce.start({ server, code, tabId: tab.id });
    }, [BASE, rec.pairingCode] as const);
    await sleep(500);

    await page.getByRole("link", { name: /Aurora Bakery/ }).click();
    await page.getByRole("link", { name: /Prepare invoice email/i }).click();
    await page.getByLabel("To").fill("billing@aurorabakery.example");
    await page.getByLabel("Subject").fill("Invoice INV-1041");
    await page.getByLabel("Message").fill("Hello from the extension test");
    await page.getByLabel("Attachment").selectOption("INV-1041");
    await sleep(800);
    await page.getByRole("button", { name: "Create draft" }).click();
    await sleep(1500);
    await worker.evaluate(() => (globalThis as any).donce.stop());
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }

  await post(`/api/recordings/${rec.id}`, { action: "stop" });
  const saved = await (await fetch(`${BASE}/api/recordings/${rec.id}`, { headers })).json();
  const events = saved.events as any[];
  assert.ok(events.every((e) => e.source === "extension"), "recorded by the extension only");
  assert.deepEqual(events.filter((e) => e.type === "fill").map((e) => e.value), [
    "billing@aurorabakery.example",
    "Invoice INV-1041",
    "Hello from the extension test",
  ]);
  assert.equal(events.filter((e) => e.type === "click").length, 3, JSON.stringify(events.map((e) => e.type)));

  const compiled = await post(`/api/recordings/${rec.id}/compile`, { name: "From the extension" });
  assert.ok(compiled.workflowId, JSON.stringify(compiled));
  assert.deepEqual(compiled.spec.inputs.map((i: any) => i.id).sort(), ["attachment", "message", "recipient", "subject"]);
});
