import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { launchClean } from "../src/lib/browser";
import { executeStep, StepError } from "../src/lib/runtime/interpreter";
import { validateSpec } from "../src/lib/workflow/schema";

let server: Server, browser: Browser, page: Page, origin: string;
let confirmedHits = 0;
let foreignOrigin = "";
let foreign: Server;

const HOME = `<!doctype html><title>Engine test</title><body>
<button onclick="alert('Saved!')">Say hi</button>
<button onclick="if (confirm('Really delete?')) fetch('/confirmed')">Delete it</button>
<a href="/next" target="_blank">New tab link</a>
<a href="FOREIGN/away">Go to another site</a>
<button onclick="window.open('/next')">Open window</button>
<button onclick="document.title='clicked'">Plain</button>
<table id="t"><thead><tr><th>Name</th><th>Amount</th></tr></thead><tbody><tr><td>Asha</td><td>10</td></tr><tr><td>Bo</td><td>20</td></tr></tbody></table><ul id="l"><li>one</li><li>two</li></ul>
<div id="card" draggable="true" ondragstart="event.dataTransfer.setData('t','x')" style="width:120px;height:40px;background:#eee">Card A</div>
<div id="lane" ondragover="event.preventDefault()" ondrop="event.preventDefault(); document.title='dropped'" style="width:200px;height:80px;background:#cde">Done lane</div>
<div id="slot"></div>
<script>setTimeout(()=>{slot.innerHTML='<button onclick="document.title=\\'late\\'">Late button</button>'},1200)</script>
<div style="height:3000px"></div><button onclick="document.title='bottom'">Far below</button>
<iframe srcdoc="<button onclick=&quot;parent.document.title='from frame'&quot;>Inside frame</button>"></iframe>
<iframe id="foreign" src="FOREIGN/frame"></iframe>
</body>`;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === "/confirmed") {
      confirmedHits++;
      return res.end("ok");
    }
    res.setHeader("content-type", "text/html");
    res.end(req.url === "/next" || req.url?.startsWith("/recaptcha") ? "<title>Next page</title><p>Next</p>" : req.url === "/frame" ? "<button>Same-site frame button</button>" : HOME.replaceAll("FOREIGN", foreignOrigin));
  });
  foreign = createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<button>Foreign frame button</button>");
  });
  await new Promise<void>((r) => foreign.listen(0, "127.0.0.1", r));
  foreignOrigin = `http://localhost:${(foreign.address() as { port: number }).port}`;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await launchClean([origin, foreignOrigin]); // the foreign site is reachable by the browser, just not allowed by the workflow
  page = await (await browser.newContext()).newPage();
});
after(async () => {
  await browser?.close();
  server?.close();
  foreign?.close();
});

const click = async (text: string, timeoutMs = 5000) => {
  const checked = validateSpec({
    schemaVersion: 1, id: "e", version: 1, name: "Engine", description: "", allowedOrigins: [origin], inputs: [],
    steps: [{ id: "s1", kind: "click", label: text, timeoutMs, locators: [{ strategy: "text", value: text, weight: 90 }], sideEffect: "local-write" }],
  });
  assert.ok(checked.ok);
  const spec = (checked as { spec: Parameters<typeof executeStep>[1]["spec"] }).spec;
  return executeStep(spec.steps[0]!, { page, spec, inputs: {}, runDir: mkdtempSync(join(tmpdir(), "eng-")) });
};
const extract = async (selector: string) => {
  const checked = validateSpec({
    schemaVersion: 1, id: "x", version: 1, name: "Extract", description: "", allowedOrigins: [origin], inputs: [],
    steps: [{ id: "x1", kind: "extract", label: "Read", locators: [{ strategy: "css", value: selector, weight: 90 }] }],
  });
  assert.ok(checked.ok);
  const spec = (checked as { spec: Parameters<typeof executeStep>[1]["spec"] }).spec;
  return executeStep(spec.steps[0]!, { page, spec, inputs: {}, runDir: mkdtempSync(join(tmpdir(), "eng-")) });
};
const drag = async (from: string, to: string) => {
  const checked = validateSpec({
    schemaVersion: 1, id: "g", version: 1, name: "Drag", description: "", allowedOrigins: [origin], inputs: [],
    steps: [{ id: "g1", kind: "drag", label: `Move ${from}`, locators: [{ strategy: "text", value: from, weight: 90 }], dropTarget: [{ strategy: "text", value: to, weight: 90 }], sideEffect: "local-write" }],
  });
  if (!checked.ok) throw new Error(checked.errors.join("; "));
  const spec = (checked as { spec: Parameters<typeof executeStep>[1]["spec"] }).spec;
  return executeStep(spec.steps[0]!, { page, spec, inputs: {}, runDir: mkdtempSync(join(tmpdir(), "eng-")) });
};
const fresh = () => page.goto(origin);
const code = (c: string) => (e: unknown) => e instanceof StepError && e.code === c;

describe("browser engine", () => {
  it("waits for a control that appears after the page loads", async () => {
    await fresh();
    assert.equal(await page.getByText("Late button").count(), 0, "not there yet");
    await click("Late button");
    assert.equal(await page.title(), "late");
  });

  it("scrolls to a control far below the fold", async () => {
    await fresh();
    await click("Far below");
    assert.equal(await page.title(), "bottom");
  });

  it("notes a plain alert in the evidence and carries on", async () => {
    await fresh();
    const r = await click("Say hi");
    assert.deepEqual(r.evidence.alerts, ["Saved!"]);
  });

  it("cancels a confirm, never answers it, and reports the step as not done", async () => {
    await fresh();
    confirmedHits = 0;
    await assert.rejects(click("Delete it"), code("unexpected-dialog"));
    await page.waitForTimeout(300);
    assert.equal(confirmedHits, 0, "the page's destructive request was never sent");
  });

  it("opens a new-tab link in the same tab", async () => {
    await fresh();
    await click("New tab link");
    await page.waitForURL(/\/next$/);
    assert.equal(page.context().pages().length, 1);
  });

  it("closes a window the page opens by itself and says so", async () => {
    await fresh();
    await assert.rejects(click("Open window"), code("popup-closed"));
    await page.waitForTimeout(300);
    assert.equal(page.context().pages().length, 1, "the extra window is gone");
  });

  it("reports a control that never shows up, with evidence, after a short wait", async () => {
    await fresh();
    const started = Date.now();
    await assert.rejects(click("Does not exist"), code("locator-not-found"));
    assert.ok(Date.now() - started < 9000);
  });

  it("clicks inside a frame that belongs to the same page", async () => {
    await fresh();
    await click("Inside frame");
    assert.equal(await page.title(), "from frame");
  });

  it("never searches or clicks a frame from another site", async () => {
    await fresh();
    await page.frameLocator("#foreign").locator("button").waitFor();
    await assert.rejects(click("Foreign frame button"), code("locator-not-found"));
  });

  it("reads a table as rows keyed by their headings, and a list as items", async () => {
    await fresh();
    const t = await extract("#t");
    assert.deepEqual(t.output.rows, [{ Name: "Asha", Amount: "10" }, { Name: "Bo", Amount: "20" }]);
    assert.equal(t.output.total, 2);
    const l = await extract("#l");
    assert.deepEqual(l.output.items, ["one", "two"]);
    const plain = await extract("title");
    assert.equal("rows" in plain.output, false);
  });

  it("stops when a click takes the page to a site the workflow does not allow", async () => {
    await fresh();
    await assert.rejects(click("Go to another site"), code("left-allowed-site"));
    assert.equal(page.url(), "about:blank", "the foreign page is closed off");
  });

  it("says plainly when a captcha is in the way, instead of reporting a broken workflow", async () => {
    await fresh();
    await page.evaluate(() => {
      document.body.insertAdjacentHTML("beforeend", "<p>Please verify you are a human to continue.</p>");
      const frame = document.createElement("iframe");
      frame.src = "/recaptcha/api2/anchor";
      document.body.appendChild(frame);
    });
    await page.waitForTimeout(300);
    await assert.rejects(click("Continue to checkout"), code("human-check"));
    await fresh();
    await assert.rejects(click("Continue to checkout"), code("locator-not-found"), "no captcha, so it is an ordinary missing control");
  });

  it("drags an item onto a drop area", async () => {
    await fresh();
    await drag("Card A", "Done lane");
    assert.equal(await page.title(), "dropped");
  });

  it("reports a missing item or drop area instead of guessing", async () => {
    await fresh();
    await assert.rejects(drag("Card A", "No such lane"), code("locator-not-found"));
    await assert.rejects(drag("No such card", "Done lane"), code("locator-not-found"));
  });
});
