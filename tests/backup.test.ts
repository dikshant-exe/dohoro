import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { createClient } from "@libsql/client";

const dir = mkdtempSync(join(tmpdir(), "backup-"));
process.env.DONEONCE_DATA = dir;
process.env.DONEONCE_DB = join(dir, "doneonce.db");

const spec = (name: string) => ({
  schemaVersion: 1, id: name, version: 1, name, description: "", allowedOrigins: ["http://127.0.0.1:3100"], inputs: [],
  steps: [{ id: "a", kind: "navigate", label: "Open", sideEffect: "read" }],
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

const entry = (name: string, data: Buffer) => {
  const n = Buffer.from(name);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(n.length, 0);
  h.writeUInt32BE(data.length, 4);
  return Buffer.concat([h, n, data]);
};
const pack = (...e: Buffer[]) => Buffer.concat([Buffer.from("DHBK1"), gzipSync(Buffer.concat(e))]);
const leftovers = () => readdirSync(dir).filter((n) => n.startsWith("restore-pending"));

/**
 * A computer about to start Dohoro with a restore waiting: its own data folder, holding what this one
 * holds now. Restores are applied before the database is opened, so it is done in a new process.
 */
function nextStart() {
  const home = mkdtempSync(join(tmpdir(), "next-start-"));
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(join(dir, `doneonce.db${suffix}`))) copyFileSync(join(dir, `doneonce.db${suffix}`), join(home, `doneonce.db${suffix}`));
  cpSync(join(dir, "files"), join(home, "files"), { recursive: true });
  renameSync(join(dir, "restore-pending"), join(home, "restore-pending"));
  const run = () => spawnSync(process.execPath, ["--import", "tsx", "tests/fixtures/apply-restore.ts"], { env: { ...process.env, DONEONCE_DATA: home, DONEONCE_DB: join(home, "doneonce.db") } });
  return { home, run, waiting: () => existsSync(join(home, "restore-pending", "doneonce.db")) };
}

describe("backup and restore", () => {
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
    rmSync(pendingDir(), { recursive: true, force: true });
    await db.run(sql.raw("DELETE FROM workflows"));
    void getWorkflow;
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

    await assert.rejects(stageRestore(pack(entry("db", Buffer.from("x")), entry("files/../../escape.txt", Buffer.from("x")))), /unexpected/);
    await assert.rejects(stageRestore(pack(entry("files/a.txt", Buffer.from("x")))), /no database/);
    await assert.rejects(stageRestore(pack(entry("db", Buffer.from("this is not sqlite")))), /damaged or is not from Dohoro/);
    assert.equal(restorePending(), false, "a refused file leaves nothing behind");
    writeFileSync(join(dir, "marker"), "");
  });

  it("restores a backup made by an older version and upgrades it, keeping its data", async () => {
    const { drizzle } = await import("drizzle-orm/libsql");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    const { stageRestore } = await import("../src/lib/backup");

    // Make a database that looks like version 0.6: no indexes from the last migration, and it is not recorded as applied.
    const old = join(dir, "old.db");
    copyFileSync(join(dir, "doneonce.db"), old);
    const c = createClient({ url: `file:${old}` });
    const idx = (await c.execute("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name IN (SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE INDEX%')")).rows.map((r) => String(r[0]));
    assert.ok(idx.length >= 5, "the current version has indexes"); assert.equal(idx.length, 11);
    for (const name of idx) await c.execute(`DROP INDEX "${name}"`);
    // Forget the last two migrations (the indexes, then the agent column) so they have to be applied again.
    await c.execute('ALTER TABLE runs DROP COLUMN agent_id');
    await c.execute("DELETE FROM workflows WHERE name = 'Added later'");
    await c.execute("DELETE FROM __drizzle_migrations WHERE rowid IN (SELECT rowid FROM __drizzle_migrations ORDER BY rowid DESC LIMIT 2)");
    c.close();

    await stageRestore(Buffer.concat([Buffer.from("DHBK1"), gzipSync(entry("db", readFileSync(old)))]));
    const next = nextStart();
    assert.equal(next.run().status, 0);

    const fresh = createClient({ url: `file:${join(next.home, "doneonce.db")}` });
    assert.equal((await fresh.execute("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name IN (SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE INDEX%')")).rows.length, 0, "restored as it was");
    await migrate(drizzle(fresh), { migrationsFolder: "drizzle" });
    assert.ok((await fresh.execute("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name IN (SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE INDEX%')")).rows.length >= 5, "upgraded on start");
    assert.deepEqual((await fresh.execute("SELECT name FROM workflows ORDER BY name")).rows.map((r) => String(r[0])), ["Keep me"], "data kept");
    fresh.close();
  });

  it("lets go of the checked database, whether it is accepted or refused", async () => {
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    // Linux lists the files a process holds. On Windows a held file cannot be renamed or deleted at all.
    const held = () =>
      process.platform !== "linux"
        ? []
        : readdirSync("/proc/self/fd").flatMap((fd) => {
            try {
              const file = readlinkSync(`/proc/self/fd/${fd}`);
              return file.includes("restore-pending") ? [file] : [];
            } catch {
              return [];
            }
          });
    await stageRestore(await createBackup());
    assert.deepEqual(held(), []);
    renameSync(pendingDir(), `${pendingDir()}.moved`);
    rmSync(`${pendingDir()}.moved`, { recursive: true });
    await assert.rejects(stageRestore(pack(entry("db", Buffer.from("this is not sqlite")))), /damaged or is not from Dohoro/);
    assert.deepEqual(held(), []);
    assert.deepEqual(leftovers(), [], "nothing is left behind");
  });

  it("replaces an earlier waiting restore, keeps it when an upload is refused, and leaves no working files", async () => {
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    const { saveUserFile } = await import("../src/lib/files");
    const before = readdirSync(dir).filter((n) => /^backup-.*\.db$/.test(n));
    saveUserFile("first.txt", Buffer.from("1"));
    await stageRestore(await createBackup());
    saveUserFile("second.txt", Buffer.from("2"));
    await stageRestore(await createBackup());
    assert.ok(existsSync(join(pendingDir(), "files", "second.txt")), "the later one");
    // Something left by a start that was cut short is cleared by the next upload.
    mkdirSync(`${pendingDir()}.new`);
    writeFileSync(join(`${pendingDir()}.new`, "doneonce.db"), "half");
    await assert.rejects(stageRestore(pack(entry("db", Buffer.from("this is not sqlite")))), /damaged or is not from Dohoro/);
    assert.ok(existsSync(join(pendingDir(), "files", "second.txt")), "still waiting");
    assert.deepEqual(leftovers(), ["restore-pending"]);
    assert.deepEqual(readdirSync(dir).filter((n) => /^backup-.*\.db$/.test(n)), before, "making a backup leaves no copy");
    rmSync(pendingDir(), { recursive: true });
  });

  it("puts your files back if a restore fails part-way", async () => {
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { pendingDir } = await import("../src/lib/restore");
    const { saveUserFile } = await import("../src/lib/files");
    await stageRestore(await createBackup());
    rmSync(join(pendingDir(), "files"), { recursive: true }); // it now fails after your files were set aside
    saveUserFile("mine.txt", Buffer.from("mine"));
    const next = nextStart();
    const database = readFileSync(join(next.home, "doneonce.db"));
    assert.equal(next.run().status, 1);
    assert.equal(readFileSync(join(next.home, "files", "mine.txt"), "utf8"), "mine");
    assert.ok(readFileSync(join(next.home, "doneonce.db")).equals(database), "the database was not swapped");
    assert.equal(next.waiting(), true, "the restore is still waiting");
  });

  // Only Windows refuses to replace a file that another program has open.
  it("changes nothing while another program holds the database, and restores once it lets go", { skip: process.platform !== "win32" }, async () => {
    const { createBackup, stageRestore } = await import("../src/lib/backup");
    const { saveUserFile } = await import("../src/lib/files");
    await stageRestore(await createBackup());
    saveUserFile("newer.txt", Buffer.from("newer"));
    const next = nextStart();
    const database = readFileSync(join(next.home, "doneonce.db"));
    const holder = new DatabaseSync(join(next.home, "doneonce.db"));
    holder.prepare("SELECT count(*) FROM workflows").get();
    try {
      assert.equal(next.run().status, 1);
    } finally {
      holder.close();
    }
    assert.equal(readFileSync(join(next.home, "files", "newer.txt"), "utf8"), "newer");
    assert.ok(readFileSync(join(next.home, "doneonce.db")).equals(database));
    assert.equal(next.waiting(), true);
    assert.equal(next.run().status, 0);
    assert.equal(existsSync(join(next.home, "files", "newer.txt")), false);
    assert.equal(next.waiting(), false);
  });
});
