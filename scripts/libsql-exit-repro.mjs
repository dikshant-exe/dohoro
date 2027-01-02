/**
 * Measures the crash in the database library as a process ends (libsql-js#231), with nothing of
 * Dohoro involved. Prints counts; it is a measurement, not a pass or fail.
 *   node scripts/libsql-exit-repro.mjs [runs]
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [first = "300", second] = process.argv.slice(2);
if (first === "child") {
  const { createClient } = await import("@libsql/client");
  for (let i = 0; i < 20; i++) {
    const client = createClient({ url: `file:${join(second, `${i}.db`)}` });
    await client.execute("CREATE TABLE t (a)");
    await client.execute({ sql: "INSERT INTO t VALUES (?)", args: [i] });
    await client.execute("SELECT a FROM t");
    client.close();
  }
} else {
  const codes = {};
  for (let i = 0; i < Number(first); i++) {
    const dir = mkdtempSync(join(tmpdir(), "repro-"));
    const { status, signal } = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "child", dir], { stdio: "ignore" });
    const code = signal ?? status;
    codes[code] = (codes[code] ?? 0) + 1;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(`RESULT ${process.platform}: ${first} runs, exit codes ${JSON.stringify(codes)}`);
}
