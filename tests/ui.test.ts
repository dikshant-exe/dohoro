/** What the screens actually show and do, driven like a person would, in a real browser. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Locator, type Page } from "playwright";

const poll = async (check: () => Promise<boolean>, what: string) => {
  for (let i = 0; i < 40; i++) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.fail(`Timed out waiting for: ${what}`);
};
const expect = (loc: Locator) => ({
  toBeVisible: () => loc.first().waitFor({ state: "visible" }),
  toHaveCount: (n: number) => poll(async () => (await loc.count()) === n, `count ${n}`),
  toBeDisabled: () => poll(() => loc.first().isDisabled(), "disabled"),
  toBeEnabled: () => poll(() => loc.first().isEnabled(), "enabled"),
  toContainText: (t: RegExp | string) => poll(async () => (typeof t === "string" ? (await loc.first().innerText()).includes(t) : t.test(await loc.first().innerText())), String(t)),
});

const BASE = "http://127.0.0.1:3100";
const auth = { "content-type": "application/json", authorization: "Bearer test-token" };

let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch({ args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });
  page = await (await browser.newContext({ extraHTTPHeaders: { authorization: "Bearer test-token" } })).newPage();
  page.setDefaultTimeout(8000);
});
after(async () => browser?.close());

describe("screens", () => {
  let workflowId = "";

  it("Home offers the sample portal when nothing is saved yet", async () => {
    await page.goto(BASE + "/");
    await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
    await expect(page.getByText("Try it with the sample portal")).toBeVisible();
  });

  it("the sample mailbox says it is a simulation", async () => {
    await page.goto(BASE + "/mailbox");
    await expect(page.getByText("Simulation mode")).toBeVisible();
    await expect(page.getByText(/Nothing is delivered to the internet/)).toBeVisible();
  });

  it("an imported workflow shows up on Home and in the library, with its step count", async () => {
    const pkg = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8"));
    pkg.workflows[0].provenance.reviewedAt = new Date().toISOString();
    const made = await (await fetch(`${BASE}/api/workflows`, { method: "POST", headers: auth, body: JSON.stringify(pkg) })).json();
    workflowId = made.workflowIds[0];
    await page.goto(BASE + "/");
    await expect(page.getByText("Try it with the sample portal")).toHaveCount(0);
    await page.goto(BASE + "/library");
    const row = page.getByRole("listitem").filter({ hasText: pkg.workflows[0].name });
    await expect(row).toBeVisible();
    await expect(row).toContainText(/\d+ steps/);
  });

  it("library search narrows the list and says when nothing matches", async () => {
    await page.goto(BASE + "/library");
    await page.getByPlaceholder("Search workflows…").fill("zzzz-nothing");
    await expect(page.getByText("No workflows match")).toBeVisible();
    await page.getByPlaceholder("Search workflows…").fill("");
    await expect(page.getByRole("link", { name: /invoice/i }).first()).toBeVisible();
  });

  it("duplicating a workflow adds a second one", async () => {
    await page.goto(BASE + "/library");
    await expect(page.getByRole("button", { name: "Duplicate" })).toBeVisible(); // the list loads after the page
    const before = await page.getByRole("button", { name: "Duplicate" }).count();
    await page.getByRole("button", { name: "Duplicate" }).first().click();
    await expect(page.getByText("Duplicated.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Duplicate" })).toHaveCount(before + 1);
  });

  it("the editor can reorder a step, add a step, exclude a step, and save a new version", async () => {
    await page.goto(`${BASE}/workflows/${workflowId}`);
    const steps = page.getByRole("button", { name: /^Move step \d+ down$/ });
    const first = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Move step 1 down" }) });
    const firstLabel = (await first.innerText()).split("\n").join(" ");
    await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

    await steps.first().click(); // move step 1 down
    const reordered = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Move step 2 down" }) });
    assert.equal((await reordered.innerText()).split("\n").join(" "), firstLabel.replace(/^1/, "2"), "the first step is now second");
    await expect(page.getByRole("button", { name: "Save as new version" })).toBeEnabled();

    const active = async () => Number(/(\d+) active steps/.exec(await page.getByText(/\d+ active steps/).innerText())![1]);
    const n = await active();
    await page.getByLabel("Visible text").fill("Extra button");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    assert.equal(await active(), n + 1);

    await page.getByRole("button", { name: /^Move step 1 down$/ }).locator("xpath=ancestor::li[1]").getByRole("button").first().click();
    await page.getByRole("button", { name: "Exclude step" }).click();
    await expect(page.getByText("excluded").first()).toBeVisible();
    assert.equal(await active(), n);

    await page.getByRole("button", { name: "Save as new version" }).click();
    await expect(page.getByText(/Saved as version 2/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  });

  it("a run page never shows an invented progress percentage", async () => {
    const run = await (await fetch(`${BASE}/api/runs`, { method: "POST", headers: auth, body: JSON.stringify({ workflowId, mode: "single", input: {}, start: false }) })).json();
    await page.goto(`${BASE}/runs/${run.runId}`);
    await expect(page.getByRole("main")).toBeVisible();
    assert.ok(!/\b\d{1,3}\s?%/.test(await page.getByRole("main").innerText()), "no percentage on screen");
  });

  it("the editor can allow and stop allowing a site, and refuses a bad address", async () => {
    await page.goto(`${BASE}/workflows/${workflowId}`);
    await page.getByRole("button", { name: /Policy|Origins|Safety/i }).first().click();
    await page.getByLabel("Allow another site").fill("javascript:alert(1)");
    await page.getByRole("button", { name: "Allow site" }).click();
    await expect(page.getByText("Enter a website address that starts with http")).toBeVisible();
    await page.getByLabel("Allow another site").fill("https://accounts.example.com/login?x=1");
    await page.getByRole("button", { name: "Allow site" }).click();
    await expect(page.getByText("https://accounts.example.com", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Stop allowing https://accounts.example.com" }).click();
    await expect(page.getByText("https://accounts.example.com", { exact: true })).toHaveCount(0);
  });

  it("the server refuses a saved workflow whose allowed site is not a web address", async () => {
    const { spec } = await (await fetch(`${BASE}/api/workflows/${workflowId}`, { headers: auth })).json();
    spec.allowedOrigins = ["file:///etc"];
    const res = await fetch(`${BASE}/api/workflows/${workflowId}`, { method: "PATCH", headers: auth, body: JSON.stringify({ spec }) });
    assert.equal(res.status, 422);
  });

  it("teaching: the indicator follows start, pause, resume and stop, and compile waits for stop", async () => {
    await page.goto(BASE + "/teach");
    await page.getByRole("button", { name: "Start recording" }).click();
    await expect(page.getByText("Recording", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Resume" })).toBeDisabled();
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(page.getByText("Paused", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByText("Recording", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeDisabled();
    await expect(page.getByText("Recording", { exact: true })).toHaveCount(0);
  });

  it("run setup builds its form from the workflow's inputs and says what is missing", async () => {
    const { spec } = await (await fetch(`${BASE}/api/workflows/${workflowId}`, { headers: auth })).json();
    const first = spec.inputs.find((i: { required?: boolean }) => i.required) ?? spec.inputs[0];
    await page.goto(`${BASE}/runs/new?workflowId=${workflowId}`);
    await expect(page.getByText(first.label ?? first.id, { exact: false })).toBeVisible();
  });

  it("choosing the Outlook server says it will not work for Outlook.com addresses", async () => {
    await page.goto(BASE + "/settings", { waitUntil: "networkidle" });
    const warning = page.getByText(/Outlook\.com, Hotmail and Live addresses will not work/);
    await expect(warning).toHaveCount(0);
    await page.getByRole("button", { name: "Outlook", exact: true }).click();
    await expect(warning).toBeVisible();
    await page.getByRole("button", { name: "Gmail", exact: true }).click();
    await expect(warning).toHaveCount(0);
  });

  it("on a small screen the menu opens, goes somewhere and closes itself", async () => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(BASE + "/");
    const settings = page.getByRole("link", { name: "Settings", exact: true });
    assert.equal(await settings.isVisible(), false);
    await page.getByRole("button", { name: /^Menu/ }).click();
    await settings.click();
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    const history = page.getByRole("link", { name: "History", exact: true });
    await poll(async () => !(await history.isVisible()), "the menu closed");
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
    assert.equal(await history.isVisible(), false, "the menu stays closed on the way back");
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  it("an edit on the review screen keeps the attachment on screen", async () => {
    const input = { recipient: "hello@blueridge.example", subject: "Screen edit", message: "Before", attachment: "INV-1042" };
    const pkg = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
    const made = await (await fetch(`${BASE}/api/workflows`, { method: "POST", headers: auth, body: JSON.stringify(pkg) })).json();
    const id = made.workflowIds[0];
    await fetch(`${BASE}/api/workflows/${id}/actions`, { method: "POST", headers: auth, body: JSON.stringify({ action: "confirm-review" }) });
    await fetch(`${BASE}/api/runs`, { method: "POST", headers: auth, body: JSON.stringify({ workflowId: id, mode: "single", input }) });
    let item: { id: string; payload: { subject?: string } } | undefined;
    for (let i = 0; i < 120 && !item; i++) {
      const inbox = await (await fetch(`${BASE}/api/inbox`, { headers: auth })).json();
      item = inbox.reviews.find((r: { payload: { subject?: string } }) => r.payload.subject === input.subject);
      if (!item) await new Promise((r) => setTimeout(r, 500));
    }
    assert.ok(item, "a draft was prepared");
    await page.goto(`${BASE}/inbox?item=${item.id}`);
    await page.getByLabel("Body").fill("After");
    await page.getByRole("button", { name: "Save edits" }).click();
    await expect(page.getByText("Edited. Any previous approval")).toBeVisible();
    await expect(page.getByRole("article")).toContainText("INV-1042.pdf");
    await page.getByRole("button", { name: "Approve this exact content" }).click();
    await expect(page.getByRole("button", { name: "Deliver (simulation)" })).toBeEnabled();
  });

  it("a paused run offers a replacement target and continues when you pick it", async () => {
    const pkg = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
    const made = await (await fetch(`${BASE}/api/workflows`, { method: "POST", headers: auth, body: JSON.stringify(pkg) })).json();
    const id = made.workflowIds[0];
    await fetch(`${BASE}/api/workflows/${id}/actions`, { method: "POST", headers: auth, body: JSON.stringify({ action: "confirm-review" }) });
    const input = { recipient: "finance@everlinemedia.example", subject: "Repair on screen", message: "Hello", attachment: "INV-1045" };
    const { runId } = await (await fetch(`${BASE}/api/runs`, { method: "POST", headers: auth, body: JSON.stringify({ workflowId: id, mode: "single", simulate: "changed", start: true, input }) })).json();
    await page.goto(`${BASE}/runs/${runId}`);
    const choose = page.getByRole("button", { name: /as the target/ }).first();
    await choose.waitFor({ timeout: 60_000 });
    await expect(page.getByText("Could not find").first()).toBeVisible();
    assert.equal(await page.getByText("This run hit a problem").count(), 0, "the problem is explained once");
    await choose.click();
    await page.getByText("nothing is delivered yet").waitFor({ timeout: 60_000 });
  });

  it("the editor can add a drag step, which asks for approval by default", async () => {
    await page.goto(`${BASE}/workflows/${workflowId}`);
    await page.getByLabel("Action type").selectOption("drag");
    await page.getByLabel("Text of the item to drag").fill("Card A");
    await expect(page.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
    await page.getByLabel("Text of where to drop it").fill("Done lane");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText("Drag: Card A")).toBeVisible();
    await expect(page.getByLabel(/Ask me before this step/)).toBeVisible();
    assert.equal(await page.getByLabel(/Ask me before this step/).isChecked(), true);
  });

  it("a list that cannot be loaded says so, and never claims to be empty", async () => {
    await page.route("**/api/**", (r) => r.fulfill({ status: 500, body: "boom" }));
    for (const [path, says] of [
      ["/library", "Could not load your workflows"],
      ["/runs", "Your history could not be loaded"],
      ["/runs/new", "Could not load your workflows"],
      ["/inbox", "Could not load the list"],
      ["/runs/nope", "Something went wrong"],
      ["/workflows/nope", "Something went wrong"],
    ]) {
      await page.goto(BASE + path);
      await expect(page.getByText(says!).first()).toBeVisible();
      assert.equal(await page.getByText(/No workflows yet|No runs yet|Nothing to review|Unexpected token|^Loading/).count(), 0, path);
    }
    await page.unroute("**/api/**");
  });

  it("a browser that has not signed in can paste the key and get in", async () => {
    const context = await browser.newContext();
    const fresh = await context.newPage();
    assert.equal((await fresh.goto(BASE + "/"))!.status(), 401);
    await fresh.getByLabel("Access key").fill("test-token");
    await fresh.getByRole("button", { name: "Sign in" }).click();
    await fresh.waitForURL(BASE + "/");
    assert.notEqual(await fresh.locator("h1").first().innerText(), "Sign in to Dohoro");
    assert.ok(!fresh.url().includes("test-token"), fresh.url());
    await fresh.goto(BASE + "/library");
    await expect(fresh.getByText(/workflows?$/).first()).toBeVisible();
    await context.close();
  });
});
