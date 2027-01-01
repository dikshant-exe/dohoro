import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { homedir } from "node:os";
import { safeMessage, stripPaths } from "../src/lib/safe-text";
import { friendlyError } from "../src/lib/runtime/errors";

describe("local paths never reach people", () => {
  const leaks = [
    "/home/sen/.config/dohoro/data/doneonce.db",
    "/Users/sen/Library/Application Support/dohoro/token.txt",
    "C:\\Users\\Sen\\AppData\\Roaming\\dohoro\\data\\doneonce.db",
    "\\\\server\\share\\file.csv",
    "file:///home/sen/x.csv",
    "~/Documents/list.csv",
    "/tmp/backup-123.db",
  ];
  for (const p of leaks) {
    it(`removes ${p.slice(0, 22)}`, () => {
      const out = safeMessage(`Something failed at ${p} just now`);
      assert.ok(!/sen|Users|home|tmp|AppData|server|Documents/i.test(out.replace("Something failed at", "")), out);
    });
  }
  it("turns database and file-system errors into plain wording", () => {
    for (const raw of ["SQLITE_CONSTRAINT: UNIQUE constraint failed: workflows.id", "LibsqlError: SQLITE_BUSY", "ENOENT: no such file or directory, open '/home/x/y.db'", "EACCES: permission denied, mkdir '/root/data'"]) {
      const out = safeMessage(raw);
      assert.ok(!/SQLITE|Libsql|ENOENT|EACCES|\/home|\/root/.test(out), out);
    }
  });
  it("keeps web addresses and ordinary text intact", () => {
    assert.equal(stripPaths("Refusing to open https://example.com/home/page. Only 1/2 done and/or more."), "Refusing to open https://example.com/home/page. Only 1/2 done and/or more.");
  });
  it("cleans the home folder wherever it appears and browser errors too", () => {
    assert.ok(!stripPaths(`opened ${homedir()}/x`).includes(homedir()));
    assert.ok(!friendlyError(new Error("browserType.launch: Executable doesn't exist at /root/.cache/ms-playwright/chromium/chrome")).includes("/root"));
  });
});
