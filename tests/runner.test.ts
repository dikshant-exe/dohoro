/** A list run in a real browser, against a page that stops answering. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "runner-"));
process.env.DONEONCE_DATA = dir;
process.env.DONEONCE_DB = join(dir, "doneonce.db");

describe("a list run", { timeout: 120_000 }, () => {
  it("opens a new page for the next row when one row's page stops answering", async () => {
    let visits = 0;
    const server = createServer((_req, res) => {
      res.setHeader("content-type", "text/html");
      // Only the first visit gets the button that never returns.
      res.end(++visits === 1 ? "<button onclick='while(true){}'>Go</button>" : "<button>Go</button>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    const { db } = await import("../src/db");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    await migrate(db, { migrationsFolder: "drizzle" });
    const store = await import("../src/lib/store");
    const { startRun } = await import("../src/lib/runtime/runner");
    const { validateSpec } = await import("../src/lib/workflow/schema");
    const checked = validateSpec({
      schemaVersion: 1, id: "w", version: 1, name: "Hang", allowedOrigins: [origin],
      steps: [
        { id: "n", kind: "navigate", label: "Open", locators: [{ strategy: "url", value: origin }], timeoutMs: 2000 },
        { id: "c", kind: "click", label: "Go", locators: [{ strategy: "text", value: "Go" }], timeoutMs: 2000 },
        { id: "e", kind: "extract", label: "Read", locators: [{ strategy: "css", value: "body" }], timeoutMs: 2000 },
      ],
      provenance: { reviewedAt: new Date().toISOString() },
    });
    if (!checked.ok) throw new Error(checked.errors.join("; "));
    const workflow = await store.createWorkflowFromSpec(checked.spec, { note: "t" });
    const run = await store.createRun({ workflowId: workflow!.id, workflowVersion: 1, mode: "batch", input: {} });
    await store.createBatchItems(run.id, [0, 1, 2].map((i) => ({ rowIndex: i, rowKey: `r${i}`, input: {}, status: "pending" })));
    await startRun(run.id);
    server.closeAllConnections();
    server.close();
    const items = await store.listBatchItems(run.id);
    assert.deepEqual(items.slice(1).map((i) => i.status), ["completed", "completed"], JSON.stringify(items.map((i) => i.error)));
    assert.notEqual(items[0]!.status, "completed");
  });
});
