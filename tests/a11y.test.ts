/** Accessibility: an automated WCAG 2.x A/AA scan of every main screen, and keyboard checks. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { SAMPLE_CSV } from "../src/lib/portal/data";

const BASE = "http://127.0.0.1:3100";
const axeSource = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const auth = { "content-type": "application/json", authorization: "Bearer test-token" };

let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch({ args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });
  page = await (await browser.newContext({ extraHTTPHeaders: { authorization: "Bearer test-token" } })).newPage();
});
after(async () => browser?.close());

async function scan(path: string) {
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  await page.evaluate(axeSource);
  return page.evaluate(async () => {
    // @ts-expect-error axe is injected above
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
    return r.violations.map((v: { id: string; help: string; nodes: { target: unknown[] }[] }) => `${v.id}: ${v.help} (${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")})`);
  });
}

describe("accessibility", () => {
  let workflowId = "";
  let runId = "";
  before(async () => {
    const pkg = JSON.parse(readFileSync("examples/read-client.dohoro.json", "utf8"));
    pkg.workflows[0].provenance.reviewedAt = new Date().toISOString();
    const made = await (await fetch(`${BASE}/api/workflows`, { method: "POST", headers: auth, body: JSON.stringify(pkg) })).json();
    workflowId = made.workflowIds[0];
    await fetch(`${BASE}/api/workflows/${workflowId}/actions`, { method: "POST", headers: auth, body: JSON.stringify({ action: "confirm-review" }) });
    const run = await (await fetch(`${BASE}/api/runs`, { method: "POST", headers: auth, body: JSON.stringify({ workflowId, mode: "single", input: {}, start: false }) })).json();
    runId = run.runId ?? "";
  });

  for (const path of ["/", "/teach", "/library", "/runs", "/runs/new", "/inbox", "/email", "/settings", "/legal", "/mailbox", "/portal", "/portal/clients"]) {
    it(`has no WCAG A/AA problems on ${path}`, async () => {
      assert.deepEqual(await scan(path), []);
    });
  }

  it("has no problems on a workflow and a run page", async () => {
    assert.deepEqual(await scan(`/workflows/${workflowId}`), []);
    if (runId) assert.deepEqual(await scan(`/runs/${runId}`), []);
  });

  it("runs scripts only with the request's one-time number, and nothing is blocked on any page", async () => {
    const policy = async () => {
      const res = await fetch(BASE + "/library", { headers: { authorization: "Bearer test-token" } });
      const csp = res.headers.get("content-security-policy") ?? "";
      const html = await res.text();
      return { csp, html };
    };
    const one = await policy();
    const two = await policy();
    const nonce = /'nonce-([^']+)'/.exec(one.csp)?.[1];
    assert.ok(nonce, "the policy carries a one-time number");
    assert.ok(!/script-src[^;]*unsafe-inline/.test(one.csp), "inline scripts are not allowed in general");
    assert.notEqual(nonce, /'nonce-([^']+)'/.exec(two.csp)?.[1], "a new number for every request");
    const inline = [...one.html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)];
    assert.ok(inline.length > 0, "the page has inline scripts");
    for (const tag of inline) assert.ok(tag[1]!.includes(`nonce="${nonce}"`), `inline script without the number: <script${tag[1]}>`);

    // In a real browser: no script is blocked and the page still comes alive.
    const problems: string[] = [];
    page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(String(e)));
    for (const path of ["/", "/teach", "/library", "/runs", "/inbox", "/email", "/settings", "/portal"]) {
      await page.goto(BASE + path, { waitUntil: "networkidle" });
    }
    await page.goto(BASE + "/settings", { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Safety limits" }).waitFor(); // drawn by scripts after loading
    assert.deepEqual(problems, []);
    page.removeAllListeners("console");
    page.removeAllListeners("pageerror");
  });

  it("has no problems on pages full of real data, at desktop and at 320 pixels wide, light and dark", { timeout: 200_000 }, async () => {
    const api = async (path: string, body?: unknown) =>
      (await fetch(BASE + path, body ? { method: "POST", headers: auth, body: JSON.stringify(body) } : { headers: auth })).json() as Promise<any>;
    const pkg = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
    const id = (await api("/api/workflows", pkg)).workflowIds[0];
    await api(`/api/workflows/${id}/actions`, { action: "confirm-review" });
    const pre = await api("/api/preflight", { workflowId: id, csv: SAMPLE_CSV });
    const batch = (await api("/api/runs", { workflowId: id, mode: "batch", csv: SAMPLE_CSV, mapping: pre.mapping })).runId;
    let status = "";
    for (let i = 0; i < 300 && status !== "awaiting-review"; i++) {
      await new Promise((r) => setTimeout(r, 300));
      status = (await api(`/api/runs/${batch}`)).run.status;
    }
    assert.equal(status, "awaiting-review");
    assert.ok((await api("/api/mailbox")).messages.length > 0, "the sample mailbox has content to check");

    const found: string[] = [];
    for (const [width, colorScheme] of [[1280, "light"], [320, "light"], [1280, "dark"], [320, "dark"]] as const) {
      const context = await browser.newContext({ extraHTTPHeaders: { authorization: "Bearer test-token" }, viewport: { width, height: 800 }, colorScheme });
      const view = await context.newPage();
      for (const path of ["/", "/inbox", "/email", "/settings", "/mailbox", "/runs", `/workflows/${id}`, `/runs/${batch}`]) {
        await view.goto(BASE + path, { waitUntil: "networkidle" });
        await view.evaluate(axeSource);
        const problems = await view.evaluate(async () => {
          // @ts-expect-error axe is injected above
          const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
          return r.violations.map((v: { id: string; nodes: { target: unknown[] }[] }) => `${v.id} (${v.nodes[0]!.target.join(" ")})`);
        });
        const sideways = await view.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (sideways > 1) problems.push(`scrolls sideways by ${sideways}px`);
        if (problems.length) found.push(`${width}px ${colorScheme} ${path}: ${problems.join("; ")}`);
      }
      await context.close();
    }
    assert.deepEqual(found, []);
  });

  it("has no problems in states that appear only after you do something", { timeout: 200_000 }, async () => {
    const found: string[] = [];
    for (const [width, colorScheme] of [[1280, "light"], [320, "dark"]] as const) {
      const context = await browser.newContext({ extraHTTPHeaders: { authorization: "Bearer test-token" }, viewport: { width, height: 800 }, colorScheme });
      const view = await context.newPage();
      view.setDefaultTimeout(8000);
      const check = async (state: string) => {
        await view.evaluate(axeSource);
        const problems = await view.evaluate(async () => {
          // @ts-expect-error axe is injected above
          const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
          return r.violations.map((v: { id: string; nodes: { target: unknown[] }[] }) => `${v.id} (${v.nodes[0]!.target.join(" ")})`);
        });
        const sideways = await view.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (sideways > 1) problems.push(`scrolls sideways by ${sideways}px`);
        if (problems.length) found.push(`${width}px ${colorScheme} ${state}: ${problems.join("; ")}`);
      };

      await view.goto(BASE + "/settings", { waitUntil: "networkidle" });
      await view.getByRole("button", { name: "Outlook", exact: true }).click();
      await view.getByLabel("Agent name").fill("An assistant with a fairly long name");
      await view.getByRole("button", { name: "Create key" }).click();
      await view.getByText("Copy it now").waitFor();
      await check("settings with the Outlook warning and a new key");

      await view.getByRole("button", { name: "Save email account" }).click(); // empty form
      await view.getByRole("button", { name: "Test sign-in" }).click();
      await view.getByRole("alert").first().waitFor();
      await check("settings with an error");

      await view.goto(`${BASE}/runs/new?workflowId=${workflowId}`, { waitUntil: "networkidle" });
      await check("starting a run");

      await view.goto(BASE + "/teach", { waitUntil: "networkidle" });
      await view.getByRole("button", { name: "Start recording" }).first().click();
      await view.getByText("Recording", { exact: true }).first().waitFor();
      await check("teaching while recording");
      await view.getByRole("button", { name: /Discard/ }).click().catch(() => undefined);
      await context.close();
    }
    assert.deepEqual(found, []);
  });

  it("keeps the keyboard inside the first-run agreement, and passes the scan there", async () => {
    const context = await browser.newContext({ extraHTTPHeaders: { authorization: "Bearer test-token" } });
    const view = await context.newPage();
    // As on a new computer: nothing accepted yet.
    await view.route("**/api/accept", (route) => route.fulfill({ json: { accepted: false } }));
    await view.goto(BASE + "/", { waitUntil: "networkidle" });
    await view.getByRole("dialog").waitFor();
    for (let i = 0; i < 8; i++) {
      assert.ok(await view.evaluate(() => Boolean(document.activeElement?.closest("dialog")) || document.activeElement === document.body), `focus left the dialog after ${i} tabs`);
      await view.keyboard.press("Tab");
    }
    await view.keyboard.press("Escape");
    await view.keyboard.press("Escape");
    assert.equal(await view.getByRole("dialog").isVisible(), true, "Escape does not skip the agreement");
    await view.evaluate(axeSource);
    const problems = await view.evaluate(async () => {
      // @ts-expect-error axe is injected above
      return (await window.axe.run(document)).violations.map((v: { id: string }) => v.id);
    });
    assert.deepEqual(problems, []);
    await context.close();
  });

  it("shows a signed-out browser a sign-in page with no problems", async () => {
    const context = await browser.newContext({ bypassCSP: true });
    const view = await context.newPage();
    await view.goto(BASE + "/");
    await view.evaluate(axeSource);
    const problems = await view.evaluate(async () => {
      // @ts-expect-error axe is injected above
      return (await window.axe.run(document)).violations.map((v: { id: string }) => v.id);
    });
    assert.deepEqual(problems, []);
    await context.close();
  });

  it("offers a skip link first, and it moves focus to the content", async () => {
    await page.goto(BASE + "/library");
    await page.keyboard.press("Tab");
    const first = page.getByRole("link", { name: "Skip to content" });
    assert.equal(await first.evaluate((el) => el === document.activeElement), true);
    assert.ok((await first.boundingBox())!.y >= 0, "visible when focused");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "content");
  });

  it("can reach every sidebar link with the keyboard, each showing a focus outline", async () => {
    await page.goto(BASE + "/library");
    const names = new Set<string>();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        if (el === document.body) return { name: "", outline: "skip", width: "" }; // focus left the page
        return { name: (el.textContent ?? "").trim().slice(0, 40), outline: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth };
      });
      if (info.name) names.add(info.name);
      assert.notEqual(info.outline, "none", `no focus outline on "${info.name}"`);
    }
    for (const n of ["Home", "Teach a task", "Workflows", "History", "Email", "Settings"]) assert.ok(names.has(n), `${n} not reachable`);
  });
});
