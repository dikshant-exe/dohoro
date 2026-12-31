/** Things that go wrong outside the happy path: a crash mid-write, odd files, huge input. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

describe("odd and oversized files", () => {
  it("refuses a CSV too wide or too long to hold, without building it first", async () => {
    const { parseCsv } = await import("../src/lib/csv");
    const header = Array.from({ length: 5000 }, (_, i) => `c${i}`).join(",");
    const wide = parseCsv(`${header}\n${"x\n".repeat(100_000)}`);
    assert.match(wide.errors[0]!.message, /more than 200 columns/);
    assert.equal(wide.rows.length, 0);
    assert.match(parseCsv(`a\n${"x\n".repeat(50_000)}`).errors[0]!.message, /more than 10,000 rows/);
    assert.equal(parseCsv(`a\n${"x\n".repeat(5000)}`).rows.length, 5000);
  });

  it("keeps rows apart when a value holds a lone quote mark", async () => {
    const { parseCsv } = await import("../src/lib/csv");
    const got = parseCsv('name,item,email\nAnn,5" pipe,ann@x.com\nBob,bolt,bob@x.com\nCat,6" pipe,cat@x.com\n');
    assert.deepEqual(got.rows.map((r) => [r.name, r.item]), [["Ann", '5" pipe'], ["Bob", "bolt"], ["Cat", '6" pipe']]);
    assert.equal(parseCsv('a,b\n1, "x, y"\n').rows[0]!.b, "x, y");
  });

  it("reads old Mac line endings", async () => {
    const { parseCsv } = await import("../src/lib/csv");
    assert.deepEqual(parseCsv("name,email\rA,a@x.com\rB,b@x.com\r").rows.map((r) => r.email), ["a@x.com", "b@x.com"]);
  });

  it("says so instead of garbling a file that is not UTF-8", async () => {
    const { readCsvFile } = await import("../src/lib/csv");
    assert.equal(await readCsvFile(new Blob(["name\nRenée\n"])), "name\nRenée\n");
    await assert.rejects(readCsvFile(new Blob([Buffer.from("name\nRen\xe9e\n", "latin1")])), /not saved as UTF-8/);
  });

  it("keeps two uploaded files whose long names begin alike", async () => {
    process.env.DONEONCE_DATA = temp();
    const { saveUserFile, listUserFiles } = await import("../src/lib/files");
    const start = "счёт-".repeat(30);
    saveUserFile(`${start}ALPHA.pdf`, new Uint8Array([1]));
    saveUserFile(`${start}BETA.pdf`, new Uint8Array([2]));
    assert.equal(listUserFiles().length, 2);
  });

  it("keeps a recorded action whose value or link is too long, and asks for the value later", async () => {
    const { sanitizeEvent } = await import("../src/lib/recorder/events");
    const e = sanitizeEvent({ seq: 1, ts: "t", origin: "http://a", url: "http://a/", type: "fill", value: "x".repeat(20_000), target: { tag: "textarea", href: `data:${"y".repeat(5000)}` } });
    assert.equal(e.redacted, true);
    assert.equal(e.value, undefined);
    assert.equal(e.target?.href, undefined);
  });
});

describe("saved website sign-ins", () => {
  it("are kept through a start that has no key, and unlock when it is back", async () => {
    const home = temp();
    process.env.DONEONCE_DATA = home;
    const key = Buffer.alloc(32, 9).toString("base64");
    process.env.DONEONCE_KEY = key;
    const { lockProfile, unlockProfile } = await import("../src/lib/profile-vault");
    const profile = join(home, "browser-profile");
    mkdirSync(profile);
    writeFileSync(join(profile, "Cookies"), "signed in");
    assert.equal(lockProfile(profile), "locked");
    delete process.env.DONEONCE_KEY;
    process.env.DONEONCE_KEY_STATE = "unavailable";
    assert.equal(unlockProfile(profile), false);
    delete process.env.DONEONCE_KEY_STATE;
    process.env.DONEONCE_KEY = key;
    assert.equal(unlockProfile(profile), true);
    assert.equal(readFileSync(join(profile, "Cookies"), "utf8"), "signed in");
    delete process.env.DONEONCE_KEY;
  });
});

describe("the release step", { skip: process.platform === "win32" && "runs on Linux in CI" }, () => {
  // The workflow only runs on main, so its script is exercised here against a stand-in for `gh`.
  const script = /name: |GH_TOKEN[^\n]*\n {8}run: \|\n((?: {10}.*\n)+)/g;
  const body = [...readFileSync(".github/workflows/release.yml", "utf8").matchAll(script)].map((m) => m[1]).find(Boolean)!;
  const publish = (view: string) => {
    const home = temp();
    writeFileSync(join(home, "gh"), `#!/bin/bash\necho "$@" >> calls\nif [ "$2" = view ]; then ${view}; fi\n`, { mode: 0o755 });
    mkdirSync(join(home, "files"));
    writeFileSync(join(home, "files", "Dohoro.exe"), "x");
    writeFileSync(join(home, "package.json"), '{"version":"9.9.9"}');
    const run = spawnSync("bash", ["-e", "-c", body], { cwd: home, env: { ...process.env, PATH: `${home}:${process.env.PATH}`, GITHUB_SHA: "abc" }, encoding: "utf8" });
    return { code: run.status, calls: readFileSync(join(home, "calls"), "utf8"), out: run.stdout };
  };

  it("makes only a draft when there is no release", () => {
    const made = publish('echo "release not found" >&2; exit 1');
    assert.equal(made.code, 0);
    assert.match(made.calls, /release create v9\.9\.9 files\/Dohoro\.exe --draft /);
  });
  it("refreshes its own draft", () => {
    const made = publish("echo true");
    assert.match(made.calls, /release upload v9\.9\.9 .*--clobber/);
    assert.doesNotMatch(made.calls, /release create/);
  });
  it("never touches a published release", () => {
    const made = publish("echo false");
    assert.equal(made.code, 0);
    assert.doesNotMatch(made.calls, /release (create|upload|edit)/);
    assert.match(made.out, /already published/);
  });
  it("stops when GitHub cannot say whether a release exists", () => {
    const made = publish('echo "HTTP 502" >&2; exit 1');
    assert.notEqual(made.code, 0);
    assert.doesNotMatch(made.calls, /release (create|upload|edit)/);
  });
});

describe("the installer build steps", { skip: process.platform === "win32" && "runs on Linux in CI" }, () => {
  // Signing needs certificates nobody has yet, so the commands are checked against a stand-in for npm.
  const mac = JSON.parse(readFileSync("package.json", "utf8")).build.mac;
  const step = (file: string, name: string) => {
    const block = readFileSync(file, "utf8").split(`- name: ${name}\n`)[1]!.split(/\n {6}(?:- |# )/)[0]!;
    const run = /\n {8}run: (\|\n(?:(?: {10}.*)?\n?)+|.*)/.exec(block)![1]!;
    return run.startsWith("|") ? run.slice(1) : run;
  };
  const build = (script: string, env: Record<string, string>) => {
    const home = temp();
    writeFileSync(join(home, "npm"), `#!/bin/bash\necho "$@" > calls\n`, { mode: 0o755 });
    const run = spawnSync("bash", ["-e", "-c", script], { cwd: home, env: { ...process.env, PATH: `${home}:${process.env.PATH}`, APPLE_TEAM_ID: "", CSC_LINK: "", ...env }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return readFileSync(join(home, "calls"), "utf8").trim();
  };

  // Ad hoc, not skipped: skipping leaves Apple chip builds with a signature macOS calls broken.
  const adHoc = /-c\.mac\.identity=- -c\.mac\.hardenedRuntime=false/;

  for (const file of [".github/workflows/ci.yml", ".github/workflows/release.yml"]) {
    it(`${file.split("/").pop()}: signs on a Mac only when there is a certificate, and only then`, () => {
      // electron-builder never signs while the setting is null, whatever certificate it is given.
      assert.notEqual(mac.identity, null, "package.json would stop every Mac build from being signed");
      const unsigned = step(file, "Build installers (unsigned)");
      assert.match(build(unsigned, { RUNNER_OS: "macOS" }), adHoc);
      const signed = step(file, "Build installers (signed)");
      const withCertificate = build(signed, { RUNNER_OS: "macOS", CSC_LINK: "certificate", APPLE_TEAM_ID: "TEAM" });
      assert.doesNotMatch(withCertificate, /identity=|hardenedRuntime/);
      assert.match(withCertificate, /-c\.mac\.notarize=true/);
      // Only a Windows certificate is stored: the Mac build stays unsigned, as before.
      assert.match(build(signed, { RUNNER_OS: "macOS" }), adHoc);
      assert.equal(build(signed, { RUNNER_OS: "Windows" }), "run desktop:dist");
    });
  }
});

describe("a database upgrade that stops part way", () => {
  it("leaves the database as it was, so it can simply run again", async () => {
    const { createClient } = await import("@libsql/client");
    const { drizzle } = await import("drizzle-orm/libsql");
    const { migrate } = await import("drizzle-orm/libsql/migrator");
    const { cpSync, mkdtempSync, readFileSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "dohoro-migration-"));
    const client = createClient({ url: `file:${join(dir, "db")}` });
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: "drizzle" });
    await client.execute("CREATE TABLE kept (x)");
    await client.execute("INSERT INTO kept VALUES (7)");
    const applied = async () => Number((await client.execute("SELECT count(*) AS n FROM __drizzle_migrations")).rows[0]!.n);
    const before = await applied();

    const next = join(dir, "drizzle");
    cpSync("drizzle", next, { recursive: true });
    const journal = JSON.parse(readFileSync(join(next, "meta/_journal.json"), "utf8"));
    journal.entries.push({ ...journal.entries.at(-1), idx: journal.entries.length, tag: "9999_stops", when: Date.now() + 1000 });
    writeFileSync(join(next, "meta/_journal.json"), JSON.stringify(journal));
    writeFileSync(join(next, "9999_stops.sql"), "CREATE TABLE half (x);\n--> statement-breakpoint\nDELETE FROM kept;\n--> statement-breakpoint\nINSERT INTO missing VALUES (1);\n");

    await assert.rejects(migrate(db, { migrationsFolder: next }));
    assert.equal((await client.execute("SELECT name FROM sqlite_master WHERE name = 'half'")).rows.length, 0);
    assert.equal((await client.execute("SELECT x FROM kept")).rows.length, 1);
    assert.equal(await applied(), before);
    client.close();
  });
});
