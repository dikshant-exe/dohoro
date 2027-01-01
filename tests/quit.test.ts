/**
 * Encrypting website sign-ins when things get in the way: a file another program holds (antivirus
 * scanners do this on Windows), a plain copy that cannot be removed, a browser that fails to close.
 * In every case the sign-ins must survive, and nothing may be deleted that was not saved first.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "dohoro-quit-test-"));
const saved: Record<string, string | undefined> = {};
before(() => {
  for (const name of ["DONEONCE_KEY", "DONEONCE_DATA"]) saved[name] = process.env[name];
  process.env.DONEONCE_KEY = Buffer.alloc(32, 9).toString("base64");
  process.env.DONEONCE_DATA = join(root, "data");
});
after(() => {
  for (const [name, value] of Object.entries(saved)) value === undefined ? delete process.env[name] : (process.env[name] = value);
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const FILES: Record<string, string> = { "Default/Network/Cookies": "session cookie", "Default/Preferences": "preferences", "Local State": "state" };
let n = 0;
function profile() {
  const dir = join(root, `profile-${n++}`);
  for (const [name, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  // As after any earlier start: the folder carries the mark that says it is the unlocked copy.
  writeFileSync(join(dir, ".dohoro-unlocked"), "");
  return dir;
}
/** Opens again the way the next start does, and checks every sign-in file is back. */
async function intact(dir: string) {
  const { unlockProfile } = await import("../src/lib/profile-vault");
  assert.equal(unlockProfile(dir), true);
  for (const [name, text] of Object.entries(FILES)) assert.equal(readFileSync(join(dir, name), "utf8"), text, name);
}

/** Holds a Windows file open from another process. `share` says what others may still do with it. */
async function hold(file: string, share: "None" | "Read", ms: number) {
  const child: ChildProcess = spawn(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command", `$f = [IO.File]::Open($env:HOLD_FILE, 'Open', 'Read', '${share}'); [Console]::Out.WriteLine('held'); Start-Sleep -Milliseconds ${ms}; $f.Close()`],
    { env: { ...process.env, HOLD_FILE: file }, stdio: ["ignore", "pipe", "inherit"] },
  );
  const released = new Promise((r) => child.once("exit", r));
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on("data", (d) => String(d).includes("held") && resolve());
    child.once("exit", () => reject(new Error("could not hold the file")));
  });
  return { release: () => (child.kill(), released), released };
}

describe("encrypting sign-ins while another program holds a file (Windows)", { skip: process.platform !== "win32" }, () => {
  it("waits for a file that is briefly held, and saves it", async () => {
    const { lockProfile } = await import("../src/lib/profile-vault");
    const dir = profile();
    const lock = await hold(join(dir, "Default/Network/Cookies"), "None", 800);
    assert.equal(lockProfile(dir), "locked");
    await lock.released;
    assert.equal(existsSync(dir), false);
    await intact(dir);
  });

  it("never leaves a file out of the encrypted copy and then deletes the rest", async () => {
    const { lockProfile } = await import("../src/lib/profile-vault");
    const dir = profile();
    const lock = await hold(join(dir, "Default/Network/Cookies"), "None", 60_000);
    assert.equal(lockProfile(dir), "failed");
    assert.equal(existsSync(`${dir}.enc`), false, "a copy without the cookies must not be written");
    await lock.release();
    for (const [name, text] of Object.entries(FILES)) assert.equal(readFileSync(join(dir, name), "utf8"), text, name);
    assert.equal(lockProfile(dir), "locked", "and the next attempt succeeds");
    await intact(dir);
  });

  it("replaces an encrypted copy that is briefly held", async () => {
    const { lockProfile, unlockProfile } = await import("../src/lib/profile-vault");
    const dir = profile();
    assert.equal(lockProfile(dir), "locked");
    assert.equal(unlockProfile(dir), true);
    const lock = await hold(`${dir}.enc`, "Read", 800);
    assert.equal(lockProfile(dir), "locked");
    await lock.released;
    assert.equal(existsSync(dir), false);
    await intact(dir);
  });

  // Seen in the packaged app: "removing the plain copy: EPERM ... browser-profile". A process that the
  // browser started can outlive it for a moment, and Windows will not remove a folder it is still in.
  it("waits for a process still inside the folder, then removes it", async () => {
    const { lockProfile } = await import("../src/lib/profile-vault");
    const dir = profile();
    const child = spawn(process.execPath, ["-e", "process.stdout.write('held'); setTimeout(() => {}, 2500)"], { cwd: dir, stdio: ["ignore", "pipe", "inherit"] });
    const exited = new Promise((r) => child.once("exit", r));
    await new Promise((r) => child.stdout!.once("data", r));
    const result = lockProfile(dir);
    await exited;
    assert.equal(result, "locked");
    assert.equal(existsSync(dir), false);
    await intact(dir);
  });

  it("keeps the whole encrypted copy when the plain one cannot be fully removed", async () => {
    const { lockProfile } = await import("../src/lib/profile-vault");
    const dir = profile();
    const lock = await hold(join(dir, "Default/Preferences"), "Read", 60_000);
    const result = lockProfile(dir);
    await lock.release();
    // What is left is only part of a profile, and must not replace the copy just made.
    lockProfile(dir);
    await intact(dir);
    assert.equal(result, "failed");
  });
});

describe("encrypting sign-ins when the system refuses", { skip: (process.platform === "win32" || process.getuid?.() === 0) && "needs file permissions that apply" }, () => {
  it("does not delete a file it could not read", async () => {
    const { lockProfile } = await import("../src/lib/profile-vault");
    const dir = profile();
    const cookies = join(dir, "Default/Network/Cookies");
    chmodSync(cookies, 0o000);
    assert.equal(lockProfile(dir), "failed");
    assert.equal(existsSync(`${dir}.enc`), false);
    chmodSync(cookies, 0o600);
    assert.equal(readFileSync(cookies, "utf8"), "session cookie");
  });

  it("keeps the whole encrypted copy when the plain one cannot be fully removed", async () => {
    const { lockProfile } = await import("../src/lib/profile-vault");
    const dir = profile();
    chmodSync(join(dir, "Default/Network"), 0o500);
    const result = lockProfile(dir);
    chmodSync(join(dir, "Default/Network"), 0o700);
    lockProfile(dir);
    await intact(dir);
    assert.equal(result, "failed");
  });
});

describe("quitting when closing the browser fails", () => {
  it("still encrypts the sign-ins", async () => {
    const { closeProfileAndLock } = await import("../src/lib/browser");
    const { dataDir } = await import("../src/lib/paths");
    const dir = dataDir("browser-profile");
    mkdirSync(join(dir, "Default"), { recursive: true });
    writeFileSync(join(dir, "Default/Preferences"), "preferences");
    // A browser whose close() fails never reports "closed", which is what normally starts encrypting.
    const state = globalThis as { __donceProfile?: unknown };
    state.__donceProfile = { owner: "signing in", context: { close: () => Promise.reject(new Error("browser gone")) } };
    await closeProfileAndLock();
    assert.equal(existsSync(`${dir}.enc`), true);
    assert.equal(existsSync(dir), false);
  });
});

describe("quitting when all goes well", () => {
  it("leaves no plain folder behind, not even an empty one", async () => {
    const { closeProfileAndLock } = await import("../src/lib/browser");
    const { lockProfile } = await import("../src/lib/profile-vault");
    const { dataDir } = await import("../src/lib/paths");
    const dir = dataDir("browser-profile");
    mkdirSync(join(dir, "Default"), { recursive: true });
    writeFileSync(join(dir, "Default/Preferences"), "preferences");
    const state = globalThis as { __donceProfile?: unknown; __donceLocking?: unknown };
    // As the real browser does: closing it reports "closed", which encrypts.
    state.__donceProfile = { owner: "signing in", context: { close: async () => void (state.__donceLocking = Promise.resolve(lockProfile(dir))) } };
    await closeProfileAndLock();
    assert.equal(existsSync(`${dir}.enc`), true);
    assert.equal(existsSync(dir), false);
  });
});

describe("quitting when the browser is slow to let go", () => {
  it("is given long enough by the desktop app to try twice", async () => {
    const { RELEASE_WAIT_MS } = await import("../src/lib/profile-vault");
    const limit = /SHUTDOWN_LIMIT_MS = ([\d_]+);/.exec(readFileSync("electron/main.cjs", "utf8"))?.[1];
    assert.ok(Number(limit?.replaceAll("_", "")) >= 2 * RELEASE_WAIT_MS + 10_000, `limit ${limit}`);
  });

  it("encrypts on the second attempt once the browser does", async () => {
    const { closeProfileAndLock } = await import("../src/lib/browser");
    const { lockProfileWhenClosed, RELEASE_WAIT_MS } = await import("../src/lib/profile-vault");
    const { dataDir } = await import("../src/lib/paths");
    const dir = dataDir("browser-profile");
    mkdirSync(join(dir, "Default"), { recursive: true });
    writeFileSync(join(dir, "Default/Preferences"), "preferences");
    writeFileSync(join(dir, "lockfile"), "");
    rmSync(`${dir}.enc`, { force: true });
    (globalThis as { __donceLocking?: unknown }).__donceLocking = lockProfileWhenClosed(dir);
    setTimeout(() => rmSync(join(dir, "lockfile")), RELEASE_WAIT_MS + 2000);
    await closeProfileAndLock();
    assert.equal(existsSync(`${dir}.enc`), true);
    assert.equal(existsSync(dir), false);
  });
});

describe("an encrypted copy that cannot be opened", () => {
  // A plain folder without the mark is normally thrown away in favour of the encrypted copy.
  async function leftover(bytes: Buffer) {
    const dir = profile();
    rmSync(join(dir, ".dohoro-unlocked"));
    writeFileSync(`${dir}.enc`, bytes);
    return dir;
  }
  const untouched = (dir: string, bytes: Buffer) => {
    for (const [name, text] of Object.entries(FILES)) assert.equal(readFileSync(join(dir, name), "utf8"), text, name);
    assert.deepEqual(readFileSync(`${dir}.enc`), bytes);
  };

  it("never costs the plain folder when locking", async () => {
    const { lockProfile } = await import("../src/lib/profile-vault");
    const damaged = Buffer.from("not an encrypted copy, or one made with a lost key");
    const dir = await leftover(damaged);
    assert.equal(lockProfile(dir), "failed");
    untouched(dir, damaged);
  });

  it("never costs the plain folder when opening", async () => {
    const { unlockProfile } = await import("../src/lib/profile-vault");
    const damaged = Buffer.from("not an encrypted copy, or one made with a lost key");
    const dir = await leftover(damaged);
    assert.equal(unlockProfile(dir), false);
    untouched(dir, damaged);
  });
});

describe("a saved key that cannot be read", () => {
  it("says so, and how to recover without deleting anything", async () => {
    const { vaultState } = await import("../src/lib/vault");
    const key = process.env.DONEONCE_KEY!;
    delete process.env.DONEONCE_KEY;
    process.env.DONEONCE_KEY_STATE = "unreadable";
    try {
      const state = vaultState();
      assert.equal(state.protected, false);
      assert.match(state.reason, /cannot read its saved encryption key[\s\S]*Nothing has been deleted[\s\S]*vault\.key\.old/);
    } finally {
      process.env.DONEONCE_KEY = key;
      delete process.env.DONEONCE_KEY_STATE;
    }
  });
});

// Last on purpose: every failure above has written to the log by now.
describe("what the sign-in messages say", () => {
  it("never include the key or what is in the files", () => {
    const log = join(root, "data", "logs", "app.log");
    const text = existsSync(log) ? readFileSync(log, "utf8") : "";
    assert.equal(text.includes(process.env.DONEONCE_KEY!), false, "the encryption key is in the log");
    assert.equal(text.includes("session cookie"), false, "a cookie file's contents are in the log");
    if (process.platform === "win32" || process.getuid?.() !== 0) assert.match(text, /profile /, "nothing was logged, so this checked nothing");
  });
});
