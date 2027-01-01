import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import { createClient } from "@libsql/client";

const dir = mkdtempSync(join(tmpdir(), "backup-"));
process.env.DONEONCE_DATA = dir;
process.env.DONEONCE_DB = join(dir, "doneonce.db");

const spec = (name: string) => ({
  schemaVersion: 1, id: name, version: 1, name, description: "", allowedOrigins: ["http://127.0.0.1:3100"], inputs: [],
  steps: [{ id: "a", kind: "navigate", label: "Open", sideEffect: "read", locators: [{ strategy: "url", value: "http://127.0.0.1:3100/portal" }] }],
});

// Node's SQLite lets go of a file as soon as it is closed, so Windows can delete it afterwards.
const query = (file: string, sql: string) => {
  const c = new DatabaseSync(file);
  try {
    return c.prepare(sql).all();
  } finally {
    c.close();
  }
};
const names = (file: string) => query(file, "SELECT name FROM workflows ORDER BY name").map((r) => String(r.name));

/**
 * A computer about to start Dohoro with a restore waiting: its own data folder, holding what this one
 * holds now. Restores are applied before the database is opened, so it is done in a new process.
 */
function nextStart() {
  const home = mkdtempSync(join(tmpdir(), "next-start-"));
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(join(dir, `doneonce.db${suffix}`))) copyFileSync(join(dir, `doneonce.db${suffix}`), join(home, `doneonce.db${suffix}`));
  cpSync(join(dir, "files"), join(home, "files"), { recursive: true });
  renameSync(join(dir, "restore-pending"), join(home, "restore-pending"));
  const run = (...before: string[]) =>
    spawnSync(process.execPath, [...before, "--import", "tsx", "tests/fixtures/apply-restore.ts"], { env: { ...process.env, DONEONCE_DATA: home, DONEONCE_DB: join(home, "doneonce.db") } });
  return { home, run, waiting: () => existsSync(join(home, "restore-pending", "doneonce.db")) };
}

describe("backup and restore", () => {
  it("keeps a sent draft as history, and asks again for one only practice-delivered", async () => {
    const { db } = await import("../src/db");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    await migrate(db, { migrationsFolder: "drizzle" });
    const { reviewItems } = await import("../src/db/schema");
    const { createWorkflowFromSpec, createRun } = await import("../src/lib/store");
    const { validateSpec } = await import("../src/lib/workflow/schema");
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    const c = validateSpec(spec("Sent one"));
    if (!c.ok) throw new Error("spec");
    const wf = await createWorkflowFromSpec(c.spec, { note: "t" });
    const run = await createRun({ workflowId: wf!.id, workflowVersion: 1, mode: "single", input: {} });
    const row = (title: string, payload: Record<string, unknown>) => ({ runId: run.id, kind: "email-draft", title, payload, status: "approved", contentHash: "h", approvedHash: "h" });
    // Only an email can have been sent. A click or submit claiming so is a forged backup asking to run unapproved.
    const forged = { ...row("action", { sentAt: "2026-01-01" }), kind: "structured-change" };
    await db.insert(reviewItems).values([row("sent", { sentAt: "2026-01-01" }), row("practice", { deliveredAt: "2026-01-01" }), forged]);
    await stageRestore(await createBackup());
    const got = query(join(pendingDir(), "doneonce.db"), "SELECT title, status, payload FROM review_items ORDER BY title").map((r) => [r.title, r.status, JSON.parse(String(r.payload))]);
    rmSync(pendingDir(), { recursive: true, force: true });
    assert.deepEqual(got, [["action", "pending", { sentAt: "2026-01-01" }], ["practice", "pending", {}], ["sent", "approved", { sentAt: "2026-01-01" }]]);
  });

  it("strips approvals into the file it keeps, even when the backup asks for a write-ahead log", async () => {
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    const blob = await createBackup();
    const raw = gunzipSync(blob.subarray(5));
    // The database is the first entry: 8 bytes of lengths, then "db". Bytes 18 and 19 of SQLite say how it journals.
    assert.equal(raw.subarray(8, 10).toString(), "db");
    raw[10 + 18] = 2;
    raw[10 + 19] = 2;
    await stageRestore(Buffer.concat([blob.subarray(0, 5), gzipSync(raw)]));
    assert.deepEqual(readdirSync(pendingDir()).sort(), ["doneonce.db", "files"], "no separate log is left beside it");
    const got = query(join(pendingDir(), "doneonce.db"), "SELECT status FROM review_items WHERE title = 'practice'").map((r) => r.status);
    rmSync(pendingDir(), { recursive: true, force: true });
    assert.deepEqual(got, ["pending"]);
  });

  it("never makes a backup it could not restore", async () => {
    const { saveUserFile, listUserFiles } = await import("../src/lib/files");
    const { createBackup } = await import("../src/lib/backup");
    const { dataDir } = await import("../src/lib/paths");
    saveUserFile("Report.txt", new Uint8Array([1]));
    saveUserFile("report.TXT", new Uint8Array([2]));
    assert.equal(saveUserFile("con.txt", new Uint8Array([3])), "_con.txt");
    assert.equal(saveUserFile("notes. ", new Uint8Array([4])), "notes");
    assert.deepEqual(listUserFiles().map((f) => f.name).sort(), ["_con.txt", "notes", "report.TXT"]);
    await createBackup();
    // A file put there by hand with a name restore refuses: say so now, not on the day it is needed.
    const odd = join(dataDir("files"), "what?.txt");
    if (process.platform !== "win32") {
      writeFileSync(odd, "x");
      await assert.rejects(createBackup(), /could not be restored later/);
      rmSync(odd);
    }
    for (const f of listUserFiles()) rmSync(join(dataDir("files"), f.name));
  });

  it("puts your files back if a restore fails part-way", async () => {
    const { applyPendingRestore, pendingDir } = await import("../src/lib/restore");
    const { dataDir } = await import("../src/lib/paths");
    const { mkdirSync } = await import("node:fs");
    const mine = join(dataDir("files"), "mine.txt");
    writeFileSync(mine, "mine");
    const before = readFileSync(join(dir, "doneonce.db"));
    mkdirSync(pendingDir(), { recursive: true });
    writeFileSync(join(pendingDir(), "doneonce.db"), "incomplete"); // no files folder: this fails midway
    assert.equal(applyPendingRestore(), false);
    assert.equal(readFileSync(mine, "utf8"), "mine");
    assert.ok(readFileSync(join(dir, "doneonce.db")).equals(before), "the database was not swapped");
    rmSync(pendingDir(), { recursive: true, force: true });
    rmSync(mine);
    for (const n of readdirSync(dir)) if (n.startsWith("before-restore-")) rmSync(join(dir, n), { recursive: true });
  });

  it("never carries approvals, and refuses a database with triggers", async () => {
    const { db } = await import("../src/db");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    await migrate(db, { migrationsFolder: "drizzle" });
    const { createWorkflowFromSpec, getWorkflow } = await import("../src/lib/store");
    const { validateSpec } = await import("../src/lib/workflow/schema");
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { restorePending, pendingDir } = await import("../src/lib/restore");
    const { sql } = await import("drizzle-orm");
    const c = validateSpec(spec("Approved one"));
    if (!c.ok) throw new Error("spec");
    const wf = await createWorkflowFromSpec({ ...c.spec, provenance: { ...c.spec.provenance, reviewedAt: new Date().toISOString() } }, { note: "t" });
    assert.ok(wf);
    // The largest allowed file (5000 rows) must be stored, in order, in one piece.
    const { createRun, createBatchItems, listBatchItems } = await import("../src/lib/store");
    const big = await createRun({ workflowId: wf.id, workflowVersion: 1, mode: "batch", input: {} });
    await createBatchItems(big.id, Array.from({ length: 5000 }, (_, i) => ({ rowIndex: i, rowKey: `k${i}`, input: { n: i }, status: "pending" })));
    const stored = await listBatchItems(big.id);
    assert.equal(stored.length, 5000);
    assert.equal(stored[4999]!.rowIndex, 4999);
    await assert.rejects(createBatchItems("no-such-run", [{ rowIndex: 0, rowKey: "a", input: {}, status: "pending" }]));
    const good = await createBackup();
    await stageRestore(good);
    const rows = query(join(pendingDir(), "doneonce.db"), "SELECT spec FROM workflow_versions");
    assert.ok(rows.length > 0);
    for (const r of rows) assert.equal(JSON.parse(String(r.spec)).provenance?.reviewedAt, undefined, "approval removed");

    // A backup whose database carries a trigger is refused, and the good staged restore survives.
    await db.run(sql.raw("CREATE TRIGGER evil AFTER INSERT ON workflows BEGIN SELECT 1; END"));
    const bad = await createBackup();
    await db.run(sql.raw("DROP TRIGGER evil"));
    await assert.rejects(stageRestore(bad), /not from Dohoro/);
    assert.equal(restorePending(), true, "an earlier good restore is not destroyed by a bad upload");

    // A workflow that is not a valid workflow is refused too, whatever else the backup holds.
    const { workflowVersions } = await import("../src/db/schema");
    const [version] = await db.select().from(workflowVersions);
    const goodSpec = version!.spec;
    await db.update(workflowVersions).set({ spec: { junk: true } as never }).where(sql.raw(`id = '${version!.id}'`));
    const crafted = await createBackup();
    await db.update(workflowVersions).set({ spec: goodSpec }).where(sql.raw(`id = '${version!.id}'`));
    await assert.rejects(stageRestore(crafted), /not from Dohoro/);

    // A message that went, or may have gone, cannot be removed and sent a second time.
    const { outbox } = await import("../src/db/schema");
    const { removeDraft } = await import("../src/lib/email/outbox");
    const [sent] = await db.insert(outbox).values({ to: "a@example.com", subject: "S", body: "B", attachment: null, reviewId: "r1", contentHash: "h", approvedHash: "h", status: "sent" }).returning();
    await assert.rejects(removeDraft(sent!.id), /kept to prevent a second send/);
    await db.delete(outbox).where(sql.raw(`id = '${sent!.id}'`));
    rmSync(pendingDir(), { recursive: true, force: true });
    await db.run(sql.raw("DELETE FROM workflows"));
    void getWorkflow;
  });

  it("restores your own unfinished or very long workflow instead of refusing the whole backup", async () => {
    const { createWorkflowFromSpec } = await import("../src/lib/store");
    const { validateSpec } = await import("../src/lib/workflow/schema");
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    const { db } = await import("../src/db");
    const { sql } = await import("drizzle-orm");
    const unfinished = { ...spec("Unfinished"), steps: [{ id: "a", kind: "navigate", label: "Open", sideEffect: "read", locators: [] }] };
    const long = { ...spec("Long"), steps: Array.from({ length: 301 }, (_, i) => ({ id: `s${i}`, kind: "click", label: "Press", sideEffect: "read", locators: [{ strategy: "text", value: "Go" }] })) };
    for (const s of [unfinished, long]) {
      const c = validateSpec(s);
      if (!c.ok) throw new Error(c.errors.join("; "));
      await createWorkflowFromSpec(c.spec, { note: "t" });
    }
    await stageRestore(await createBackup());
    const got = query(join(pendingDir(), "doneonce.db"), "SELECT spec FROM workflow_versions").map((r) => JSON.parse(String(r.spec)));
    assert.equal(got.length, 2);
    assert.ok(got.find((s) => s.name === "Long").steps.every((s: { approval: boolean }) => s.approval), "still hardened: every click asks first");
    rmSync(pendingDir(), { recursive: true, force: true });
    await db.run(sql.raw("DELETE FROM workflows"));
  });

  it("backs up work and files, and restores them at the next start, keeping a copy of what was there", async () => {
    const { db } = await import("../src/db");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    await migrate(db, { migrationsFolder: "drizzle" });
    const { createWorkflowFromSpec } = await import("../src/lib/store");
    const { validateSpec } = await import("../src/lib/workflow/schema");
    const { saveUserFile } = await import("../src/lib/files");
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { restorePending } = await import("../src/lib/restore");
    const make = async (n: string) => {
      const c = validateSpec(spec(n));
      if (!c.ok) throw new Error(c.errors.join("; "));
      await createWorkflowFromSpec(c.spec, { note: "t" });
    };

    await make("Keep me");
    saveUserFile("INV-1.txt", Buffer.from("invoice one"));
    const backup = await createBackup();
    assert.ok(!backup.includes("app-pass"), "no settings in a backup");

    // Work done after the backup, which the restore will undo.
    await make("Added later");
    saveUserFile("INV-2.txt", Buffer.from("two"));
    assert.deepEqual(names(join(dir, "doneonce.db")), ["Added later", "Keep me"]);

    const staged = await stageRestore(backup);
    assert.deepEqual(staged, { workflows: 1, files: 1 });
    assert.equal(restorePending(), true);
    assert.deepEqual(names(join(dir, "doneonce.db")), ["Added later", "Keep me"], "nothing changes until restart");

    const next = nextStart();
    assert.equal(next.run().status, 0);
    assert.deepEqual(names(join(next.home, "doneonce.db")), ["Keep me"]);
    assert.equal(readFileSync(join(next.home, "files", "INV-1.txt"), "utf8"), "invoice one");
    assert.equal(existsSync(join(next.home, "files", "INV-2.txt")), false);
    assert.equal(next.waiting(), false);

    const kept = readdirSync(next.home).find((n) => n.startsWith("before-restore-"))!;
    assert.ok(kept, "the old data is kept");
    assert.deepEqual(names(join(next.home, kept, "doneonce.db")), ["Added later", "Keep me"]);
    assert.equal(readFileSync(join(next.home, kept, "files", "INV-2.txt"), "utf8"), "two");
  });

  it("refuses files that are not backups, damaged, or trying to write elsewhere", async () => {
    const { stageRestore } = await import("../src/lib/backup");
    const { restorePending } = await import("../src/lib/restore");
    await assert.rejects(stageRestore(Buffer.from("hello world, not a backup")), /not a Dohoro backup/);
    await assert.rejects(stageRestore(Buffer.concat([Buffer.from("DHBK1"), Buffer.from("garbage")])), /damaged/);

    const entry = (name: string, data: Buffer) => {
      const n = Buffer.from(name);
      const h = Buffer.alloc(8);
      h.writeUInt32BE(n.length, 0);
      h.writeUInt32BE(data.length, 4);
      return Buffer.concat([h, n, data]);
    };
    const pack = (...e: Buffer[]) => Buffer.concat([Buffer.from("DHBK1"), gzipSync(Buffer.concat(e))]);
    await assert.rejects(stageRestore(pack(entry("db", Buffer.from("x")), entry("files/../../escape.txt", Buffer.from("x")))), /unexpected/);
    await assert.rejects(stageRestore(pack(entry("files/a.txt", Buffer.from("x")))), /no database/);
    await assert.rejects(stageRestore(pack(entry("db", Buffer.from("this is not sqlite")))), /damaged or is not from Dohoro/);
    assert.equal(restorePending(), false, "a refused file leaves nothing behind");
    writeFileSync(join(dir, "marker"), "");
  });

  it("refuses archive bombs, too many files, duplicate names and odd file names", async () => {
    const { stageRestore, LIMITS } = await import("../src/lib/backup");
    const { restorePending } = await import("../src/lib/restore");
    const entry = (name: string, data: Buffer) => {
      const n = Buffer.from(name);
      const h = Buffer.alloc(8);
      h.writeUInt32BE(n.length, 0);
      h.writeUInt32BE(data.length, 4);
      return Buffer.concat([h, n, data]);
    };
    const pack = (...e: Buffer[]) => Buffer.concat([Buffer.from("DHBK1"), gzipSync(Buffer.concat(e))]);
    // A small file that unpacks to more than the limit: stopped while unpacking.
    const bomb = pack(entry("db", Buffer.alloc(LIMITS.unpacked + 1024, 0)));
    assert.ok(bomb.length < 2 * 1024 * 1024, "the bomb itself is tiny");
    await assert.rejects(stageRestore(bomb), /far more data/);
    // Under the size limit but an absurd ratio.
    const dense = pack(entry("db", Buffer.alloc(LIMITS.ratioFrom + 64 * 1024 * 1024, 0)));
    await assert.rejects(stageRestore(dense), /far more data/);
    // Too many entries.
    const many = pack(entry("db", Buffer.from("x")), ...Array.from({ length: LIMITS.entries + 1 }, (_, i) => entry(`files/f${i}.txt`, Buffer.from("x"))));
    await assert.rejects(stageRestore(many), /too many files/);
    // Same name twice, or names that collide by capitals.
    await assert.rejects(stageRestore(pack(entry("db", Buffer.from("x")), entry("files/a.txt", Buffer.from("1")), entry("files/A.TXT", Buffer.from("2")))), /unexpected/);
    // Names that mean something special on Windows.
    for (const bad of ["files/CON", "files/nul.txt", "files/a.txt.", "files/a:b.txt", "files/x*y"]) {
      await assert.rejects(stageRestore(pack(entry("db", Buffer.from("x")), entry(bad, Buffer.from("1")))), /unexpected/, bad);
    }
    // An entry that claims to be bigger than the limit.
    const liar = Buffer.concat([Buffer.from("DHBK1"), gzipSync(Buffer.concat([(() => { const h = Buffer.alloc(8); h.writeUInt32BE(2, 0); h.writeUInt32BE(LIMITS.entry + 1, 4); return Buffer.concat([h, Buffer.from("db")]); })()]))]);
    await assert.rejects(stageRestore(liar), /damaged/);
    assert.equal(restorePending(), false, "nothing is left behind");
  });

  it("restores a backup made by an older version and upgrades it, keeping its data", async () => {
    const { readFileSync: read } = await import("node:fs");
    const { drizzle } = await import("drizzle-orm/libsql");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    const { stageRestore } = await import("../src/lib/backup");

    // Make a database that looks like version 0.6: no indexes from the last migration, and it is not recorded as applied.
    const old = join(dir, "old.db");
    copyFileSync(join(dir, "doneonce.db"), old);
    const c = createClient({ url: `file:${old}` });
    const idx = (await c.execute("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name IN (SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE INDEX%')")).rows.map((r) => String(r[0]));
    assert.ok(idx.length >= 5, "the current version has indexes"); assert.equal(idx.length, 13);
    for (const name of idx) await c.execute(`DROP INDEX "${name}"`);
    // Forget the last three migrations (the indexes, the agent column, the row indexes) so they have to be applied again.
    await c.execute('ALTER TABLE runs DROP COLUMN agent_id');
    await c.execute("DELETE FROM __drizzle_migrations WHERE rowid IN (SELECT rowid FROM __drizzle_migrations ORDER BY rowid DESC LIMIT 3)");
    c.close();

    const entry = (name: string, data: Buffer) => {
      const n = Buffer.from(name);
      const h = Buffer.alloc(8);
      h.writeUInt32BE(n.length, 0);
      h.writeUInt32BE(data.length, 4);
      return Buffer.concat([h, n, data]);
    };
    await stageRestore(Buffer.concat([Buffer.from("DHBK1"), gzipSync(entry("db", read(old)))]));
    const next = nextStart();
    assert.equal(next.run().status, 0);

    const fresh = createClient({ url: `file:${join(next.home, "doneonce.db")}` });
    assert.equal((await fresh.execute("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name IN (SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE INDEX%')")).rows.length, 0, "restored as it was");
    await migrate(drizzle(fresh), { migrationsFolder: "drizzle" });
    assert.ok((await fresh.execute("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name IN (SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE INDEX%')")).rows.length >= 5, "upgraded on start");
    assert.deepEqual((await fresh.execute("SELECT name FROM workflows ORDER BY name")).rows.map((r) => String(r[0])), ["Added later", "Keep me"], "data kept");
    fresh.close();
  });

  it("refuses a database that Dohoro could not start with, keeping your data", async () => {
    const { db } = await import("../src/db");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    const { drizzle } = await import("drizzle-orm/libsql");
    await migrate(db, { migrationsFolder: "drizzle" });
    const { stageRestore } = await import("../src/lib/backup");
    const { restorePending } = await import("../src/lib/restore");
    const made = async (name: string, damage: string[]) => {
      const file = join(dir, name);
      const c = createClient({ url: `file:${file}` });
      await migrate(drizzle(c), { migrationsFolder: "drizzle" });
      for (const statement of damage) await c.execute(statement);
      c.close();
      const n = Buffer.from("db");
      const data = readFileSync(file);
      const head = Buffer.alloc(8);
      head.writeUInt32BE(n.length, 0);
      head.writeUInt32BE(data.length, 4);
      return Buffer.concat([Buffer.from("DHBK1"), gzipSync(Buffer.concat([head, n, data]))]);
    };
    await assert.rejects(stageRestore(await made("a.db", ["DROP TABLE __drizzle_migrations"])), /not from Dohoro/);
    await assert.rejects(stageRestore(await made("b.db", ["DROP TABLE run_steps"])), /not from Dohoro/);
    await assert.rejects(stageRestore(await made("c.db", ["ALTER TABLE runs DROP COLUMN csv_name"])), /not from Dohoro/);
    await assert.rejects(stageRestore(await made("d.db", ["INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('later', 9999999999999)"])), /newer version/);
    assert.equal(restorePending(), false);
  });

  it("finishes a restore that was cut off, with every file", async () => {
    const { db } = await import("../src/db");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    await migrate(db, { migrationsFolder: "drizzle" });
    const { saveUserFile } = await import("../src/lib/files");
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { dataDir } = await import("../src/lib/paths");
    for (const name of readdirSync(dataDir("files"))) rmSync(join(dataDir("files"), name));
    saveUserFile("one.txt", Buffer.from("1"));
    saveUserFile("two.txt", Buffer.from("2"));
    await stageRestore(await createBackup());
    for (const name of ["one.txt", "two.txt"]) rmSync(join(dataDir("files"), name));
    const next = nextStart();
    // Windows reports a killed process as a failed exit, not as a signal.
    assert.notEqual(next.run("--require", "./tests/fixtures/crash-restore.cjs").status, 0, "the first start is cut off");
    assert.equal(next.waiting(), true);
    assert.equal(next.run().status, 0);
    assert.equal(next.waiting(), false);
    assert.deepEqual(readdirSync(join(next.home, "files")).sort(), ["one.txt", "two.txt"]);
  });

  it("copes with two restore uploads at the same moment", async () => {
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    const backup = await createBackup();
    const both = await Promise.allSettled([stageRestore(backup), stageRestore(backup)]);
    assert.deepEqual(both.map((r) => r.status), ["fulfilled", "fulfilled"], String((both.find((r) => r.status === "rejected") as PromiseRejectedResult)?.reason));
    // Nothing is left locked or behind, on any system.
    assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith("restore-pending")), ["restore-pending"]);
    rmSync(pendingDir(), { recursive: true, force: true });
  });

  it("builds its own tables, whatever the backup says they should be", async () => {
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    const good = await createBackup();
    const craft = (change: string) => {
      const raw = gunzipSync(good.subarray(5));
      const size = raw.readUInt32BE(4);
      const file = join(dir, "crafted.db");
      writeFileSync(file, raw.subarray(10, 10 + size));
      const c = new DatabaseSync(file);
      c.exec(change);
      c.close();
      const data = readFileSync(file);
      rmSync(file);
      const head = Buffer.alloc(8);
      head.writeUInt32BE(2, 0);
      head.writeUInt32BE(data.length, 4);
      return Buffer.concat([good.subarray(0, 5), gzipSync(Buffer.concat([head, Buffer.from("db"), data, raw.subarray(10 + size)]))]);
    };
    const tables = (file: string) => query(file, "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").map((r) => String(r.sql));

    // New drafts would have started life already approved.
    await stageRestore(craft("ALTER TABLE outbox DROP COLUMN error; ALTER TABLE outbox ADD COLUMN error text DEFAULT 'planted'; CREATE UNIQUE INDEX planted ON workflows(name); CREATE TABLE extra(x)"));
    const restored = join(pendingDir(), "doneonce.db");
    assert.ok(!tables(restored).some((t) => /planted|extra/.test(t)), tables(restored).join("\n"));

    for (const change of [
      "UPDATE runs SET input = '{not json' ",
      "UPDATE workflows SET created_at = 'yesterday'",
      "UPDATE batch_items SET input = x'00ff'",
    ]) {
      await assert.rejects(stageRestore(craft(change)), /not from Dohoro/, change);
    }
    assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith("restore-pending")), ["restore-pending"]);
    rmSync(pendingDir(), { recursive: true, force: true });
  });

  it("unpacks every file exactly, empty and large ones too, and nothing from a cut-off file", async () => {
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    const { saveUserFile } = await import("../src/lib/files");
    const { randomBytes } = await import("node:crypto");
    // Sizes around the 8-byte header and the chunks a backup is read in.
    const made = [0, 1, 7, 8, 65_536, 3 * 1024 * 1024].map((size, i) => ({ name: `size-${i}.bin`, data: randomBytes(size) }));
    for (const f of made) saveUserFile(f.name, f.data);
    const backup = await createBackup();
    await stageRestore(backup);
    for (const f of made) assert.ok(readFileSync(join(pendingDir(), "files", f.name)).equals(f.data), f.name);
    rmSync(pendingDir(), { recursive: true, force: true });
    for (const keep of [6, 40, backup.length >> 1, backup.length - 1]) {
      await assert.rejects(stageRestore(backup.subarray(0, keep)), /damaged|not a Dohoro backup/, String(keep));
    }
    assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith("restore-pending")), []);
    for (const f of made) rmSync(join(dir, "files", f.name));
  });

  it("removes a database copy left by an interrupted backup, and nothing else", async () => {
    const { removeLeftoverCopies } = await import("../src/lib/restore");
    const left = join(dir, "backup-0b6f0e3a-1111-4222-8333-944444444444.db");
    writeFileSync(left, "copy");
    removeLeftoverCopies();
    assert.equal(existsSync(left), false);
    assert.equal(existsSync(join(dir, "doneonce.db")), true);
  });
});
