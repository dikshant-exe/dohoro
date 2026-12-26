/** "Delete" has to take the data with it: downloaded files, the teaching recording, and the bytes on disk. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "deletion-"));
process.env.DONEONCE_DATA = dir;
process.env.DONEONCE_DB = join(dir, "doneonce.db");

const onDisk = (marker: string) => readFileSync(join(dir, "doneonce.db")).includes(marker);
const spec = {
  schemaVersion: 1, id: "s", version: 1, name: "Delete me", description: "", allowedOrigins: ["http://127.0.0.1:3100"], inputs: [],
  steps: [{ id: "a", kind: "navigate", label: "Open", sideEffect: "read", locators: [{ strategy: "url", value: "http://127.0.0.1:3100/portal" }] }],
};

describe("deleting", () => {
  it("removes a workflow's runs, their downloaded files and the recording it came from", async () => {
    const { db } = await import("../src/db");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    await migrate(db, { migrationsFolder: "drizzle" });
    const store = await import("../src/lib/store");
    const { dataDir } = await import("../src/lib/paths");
    const { validateSpec } = await import("../src/lib/workflow/schema");
    const checked = validateSpec(spec);
    if (!checked.ok) throw new Error(checked.errors.join("; "));

    const recording = await store.createRecording({ title: "t" });
    await store.appendEvents(recording.id, [{ seq: 1, value: "TYPED-WHILE-TEACHING" }]);
    const wf = await store.createWorkflowFromSpec(checked.spec, { recordingId: recording.id, note: "t" });
    const run = await store.createRun({ workflowId: wf!.id, workflowVersion: 1, mode: "single", input: { secretish: "VALUE-USED-IN-A-RUN" } });
    const downloaded = join(dataDir("runs", run.id), "statement.txt");
    writeFileSync(downloaded, "downloaded from a website");
    assert.ok(onDisk("TYPED-WHILE-TEACHING") && onDisk("VALUE-USED-IN-A-RUN"));

    await store.deleteWorkflow(wf!.id);
    assert.equal(existsSync(downloaded), false, "the downloaded file is gone");
    assert.equal(await store.getRecording(recording.id), undefined);
    assert.equal(onDisk("TYPED-WHILE-TEACHING"), false, "overwritten, not just unlinked");
    assert.equal(onDisk("VALUE-USED-IN-A-RUN"), false);
  });

  it("forgets what was typed in a discarded recording", async () => {
    const store = await import("../src/lib/store");
    const recording = await store.createRecording({ title: "t" });
    // Every captured action rewrites the list, leaving older copies of it in the file.
    for (let seq = 1; seq <= 60; seq++) await store.appendEvents(recording.id, [{ seq, value: `TYPED-THEN-DISCARDED ${"x".repeat(200)}` }]);
    await store.controlRecording(recording.id, "discard");
    assert.deepEqual((await store.getRecording(recording.id))!.events, []);
    assert.equal(onDisk("TYPED-THEN-DISCARDED"), false);
  });
});
