import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { launchClean } from "../src/lib/browser";
import { executeStep, stepDeadline, StepError } from "../src/lib/runtime/interpreter";
import { blockedDownload } from "../src/lib/runtime/downloads";
import { validateSpec } from "../src/lib/workflow/schema";

let server: Server, browser: Browser, page: Page, origin: string;

before(async () => {
  process.env.DONEONCE_MAX_DOWNLOAD_MB = "1";
  server = createServer((req, res) => {
    const file = (req.url ?? "").slice(1);
    if (file === "") {
      res.setHeader("content-type", "text/html");
      return res.end(["ok.txt", "big.txt", "tool.exe", "report.pdf.exe"].map((f) => `<a href="/${f}">${f}</a>`).join("<br>"));
    }
    res.setHeader("content-type", "application/octet-stream");
    res.setHeader("content-disposition", `attachment; filename="${file}"`);
    res.end(file === "big.txt" ? Buffer.alloc(2 * 1024 * 1024, 65) : "hello");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await launchClean([origin]);
  page = await (await browser.newContext({ acceptDownloads: true })).newPage();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const run = async (linkText: string, dir: string) => {
  await page.goto(origin);
  const checked = validateSpec({
    schemaVersion: 1, id: "d", version: 1, name: "Download", description: "", allowedOrigins: [origin], inputs: [],
    steps: [{ id: "d1", kind: "download", label: linkText, locators: [{ strategy: "text", value: linkText, weight: 90 }], sideEffect: "local-write" }],
  });
  assert.ok(checked.ok);
  const spec = (checked as { spec: Parameters<typeof executeStep>[1]["spec"] }).spec;
  return executeStep(spec.steps[0]!, { page, spec, inputs: {}, runDir: dir });
};

describe("downloads", () => {
  it("saves an ordinary file into the run folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dl-"));
    const r = await run("ok.txt", dir);
    assert.equal(readFileSync(join(dir, "ok.txt"), "utf8"), "hello");
    assert.equal(r.output.file, "ok.txt");
  });

  it("does not let a second file of the same name replace the first", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dl-"));
    const [a, b] = [await run("ok.txt", dir), await run("ok.txt", dir)];
    assert.deepEqual([a.output.file, b.output.path === a.output.path], ["ok.txt", false]);
    assert.equal(readFileSync(join(dir, "ok (2).txt"), "utf8"), "hello");
  });

  it("gives a download far longer than a click before calling the page stuck", () => {
    const step = (kind: string) => ({ kind, timeoutMs: 10_000 }) as Parameters<typeof stepDeadline>[0];
    assert.equal(stepDeadline(step("click")), 30_000);
    assert.ok(stepDeadline(step("download")) >= 600_000);
  });

  it("refuses and deletes a file over the size limit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dl-"));
    await assert.rejects(run("big.txt", dir), (e: unknown) => e instanceof StepError && e.code === "download-too-big");
    assert.equal(existsSync(join(dir, "big.txt")), false);
  });

  it("refuses programs, including a hidden second extension", async () => {
    for (const name of ["tool.exe", "report.pdf.exe"]) {
      const dir = mkdtempSync(join(tmpdir(), "dl-"));
      await assert.rejects(run(name, dir), (e: unknown) => e instanceof StepError && e.code === "download-blocked");
      assert.equal(existsSync(join(dir, name)), false);
    }
  });

  it("recognises risky names", () => {
    assert.ok(blockedDownload("setup.MSI"));
    assert.ok(blockedDownload("a.sh"));
    for (const n of ["x.url", "x.iso", "tool.py", "setup.exe.", "setup.exe . ", "x.jnlp"]) assert.ok(blockedDownload(n), n);
    assert.equal(blockedDownload("invoice.pdf"), null);
    assert.equal(blockedDownload("data.csv"), null);
  });
});
