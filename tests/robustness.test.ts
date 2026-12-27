/** Things that go wrong outside the happy path: a crash mid-write, odd files, huge input. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";

const temp = () => mkdtempSync(join(tmpdir(), "robust-"));

/** A database of `rows` rows that all hold `value`. */
function makeDb(file: string, value: string, rows = 2000) {
  const c = new DatabaseSync(file);
  c.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
  const add = c.prepare("INSERT INTO t (v) VALUES (?)");
  c.exec("BEGIN");
  for (let i = 0; i < rows; i++) add.run(value.padEnd(500, "."));
  c.exec("COMMIT");
  c.close();
}

function inspect(file: string) {
  const c = new DatabaseSync(file);
  try {
    const check = String(c.prepare("PRAGMA integrity_check").get()?.integrity_check);
    const values = c.prepare("SELECT substr(v, 1, 3) AS v, count(*) AS n FROM t GROUP BY 1").all();
    return { check, values: values.map((r) => [r.v, r.n]) };
  } finally {
    c.close();
  }
}

describe("a restore after a crash", () => {
  it("is not damaged by the journal the stopped write left behind, and neither is the safety copy", () => {
    const home = temp();
    const db = join(home, "doneonce.db");
    makeDb(db, "old");
    // Killed in the middle of a write large enough to have reached the database file already.
    spawnSync(process.execPath, ["-e", `const c = new (require("node:sqlite").DatabaseSync)(${JSON.stringify(db)}); c.exec("PRAGMA cache_size = 1; BEGIN; UPDATE t SET v = 'new' || substr(v, 4)"); process.kill(process.pid, "SIGKILL")`]);
    assert.ok(existsSync(`${db}-journal`), "the crash left a journal");
    mkdirSync(join(home, "restore-pending", "files"), { recursive: true });
    makeDb(join(home, "restore-pending", "doneonce.db"), "bak", 2007);

    const applied = spawnSync(process.execPath, ["--import", "tsx", "tests/fixtures/apply-restore.ts"], { env: { ...process.env, DONEONCE_DATA: home, DONEONCE_DB: db } });
    assert.equal(applied.status, 0, String(applied.stderr));
    assert.deepEqual(inspect(db), { check: "ok", values: [["bak", 2007]] });
    const kept = readdirSync(home).find((n) => n.startsWith("before-restore-"))!;
    assert.deepEqual(inspect(join(home, kept, "doneonce.db")), { check: "ok", values: [["old", 2000]] });
    rmSync(home, { recursive: true, force: true });
  });
});
