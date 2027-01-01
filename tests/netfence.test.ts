import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";

process.env.DONEONCE_DATA = mkdtempSync(join(tmpdir(), "netfence-"));
process.env.DONEONCE_BROWSER = "chromium";
process.env.DONEONCE_HEADLESS = "1";

/** Two local servers. A is the allowed site. B stands for "something else on this computer" that a page must not reach. */
const hits: string[] = [];
let a: Server, b: Server, wss: WebSocketServer;
let aPort = 0, bPort = 0;
const listen = (s: Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));

before(async () => {
  b = createServer((req, res) => {
    hits.push(req.url ?? "");
    res.setHeader("access-control-allow-origin", "*");
    res.end("secret");
  });
  bPort = await listen(b);
  wss = new WebSocketServer({ server: b });
  wss.on("connection", () => hits.push("ws"));
  a = createServer((req, res) => {
    if (req.url === "/page") {
      res.setHeader("content-type", "text/html");
      res.end(`<html><body><h1>ok</h1><img src="http://127.0.0.1:${bPort}/img"><script>
        fetch("http://127.0.0.1:${bPort}/fetch").catch(()=>{});
        fetch("http://localhost:${bPort}/fetch-localhost").catch(()=>{});
        fetch("http://[::1]:${bPort}/fetch-v6").catch(()=>{});
        fetch("http://2130706433:${bPort}/fetch-decimal").catch(()=>{});
        fetch("/redirect").catch(()=>{});
        try { new WebSocket("ws://127.0.0.1:${bPort}/sock"); } catch {}
        const f=document.createElement("iframe"); f.src="http://127.0.0.1:${bPort}/frame"; document.body.append(f);
        </script></body></html>`);
    } else if (req.url === "/redirect") {
      res.statusCode = 302;
      res.setHeader("location", `http://127.0.0.1:${bPort}/redirected`);
      res.end();
    } else if (req.url === "/same") {
      res.end("same-origin ok");
    } else res.end("a");
  });
  aPort = await listen(a);
});
after(() => {
  a.close();
  b.close();
  wss.close();
});

describe("the automation browser cannot reach other things on this computer", () => {
  it("blocks a page's own requests, redirects, frames and sockets, but allows the site itself", async () => {
    const { launchClean, fence } = await import("../src/lib/browser");
    const browser = await launchClean([`http://127.0.0.1:${aPort}`]);
    try {
      const context = await browser.newContext();
      await fence(context, [`http://127.0.0.1:${aPort}`]);
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${aPort}/page`);
      await page.waitForTimeout(1500);
      assert.equal(await page.locator("h1").innerText(), "ok");
      // The allowed site's own paths still work.
      const same = await page.evaluate(async () => (await fetch("/same")).text());
      assert.equal(same, "same-origin ok");
      assert.deepEqual(hits, [], `the other service saw: ${hits.join(", ")}`);
      // Navigating by hand to it is refused too.
      await page.goto(`http://127.0.0.1:${bPort}/direct`).catch(() => {});
      assert.deepEqual(hits, []);
      // And an address spelled another way.
      await page.goto(`http://2130706433:${bPort}/decimal`).catch(() => {});
      await page.goto(`http://[::ffff:7f00:1]:${bPort}/mapped`).catch(() => {});
      assert.deepEqual(hits, []);
    } finally {
      await browser.close();
    }
  });

  it("without the fence the same page does reach it (the test is meaningful)", async () => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });
    try {
      const page = await (await browser.newContext()).newPage();
      await page.goto(`http://127.0.0.1:${aPort}/page`);
      await page.waitForTimeout(1500);
      assert.ok(hits.length > 0, "an unprotected browser reaches the other service");
    } finally {
      await browser.close();
    }
  });
});

describe("the automation browser is not handed Dohoro's secrets", () => {
  // Reads each browser process's environment from /proc, which only Linux has.
  it("starts both kinds of browser without the vault key or the access token", { skip: process.platform !== "linux" }, async () => {
    const { launchClean, openProfile, closeProfileAndLock } = await import("../src/lib/browser");
    const marker = `probe-${process.pid}-${Date.now()}`;
    const before = { key: process.env.DONEONCE_KEY, token: process.env.DONEONCE_TOKEN };
    process.env.DONEONCE_KEY = Buffer.alloc(32, 7).toString("base64");
    process.env.DONEONCE_TOKEN = marker;
    process.env.NETFENCE_KEPT = marker; // ordinary settings must still reach the browser
    const look = () => {
      let kept = 0, leaked = 0;
      for (const pid of readdirSync("/proc").filter((p) => /^\d+$/.test(p))) {
        try {
          if (!/chrom/i.test(readFileSync(`/proc/${pid}/cmdline`, "utf8"))) continue;
          const env = readFileSync(`/proc/${pid}/environ`, "utf8");
          if (env.includes(`NETFENCE_KEPT=${marker}`)) kept++;
          if (/DONEONCE_(KEY|TOKEN)=/.test(env)) leaked++;
        } catch {
          /* gone, or not ours to read */
        }
      }
      return { kept, leaked };
    };
    try {
      const clean = await launchClean();
      const first = look();
      await clean.close();
      await openProfile("test");
      const second = look();
      await closeProfileAndLock();
      for (const seen of [first, second]) {
        assert.ok(seen.kept > 0, "found the browser's processes");
        assert.equal(seen.leaked, 0);
      }
    } finally {
      delete process.env.NETFENCE_KEPT;
      for (const [name, value] of [["DONEONCE_KEY", before.key], ["DONEONCE_TOKEN", before.token]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
