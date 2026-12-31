/** The Node side of startup. Kept apart so the build never compiles it for another runtime. */
export async function start() {
  const { logError } = await import("@/lib/log");
  process.on("unhandledRejection", (err) => logError("Unhandled problem", err));
  process.on("uncaughtException", (err) => logError("Unexpected crash", err));
  // A restore chosen last time is swapped in now, before the database is opened.
  const { applyPendingRestore, removeLeftoverCopies } = await import("@/lib/restore");
  removeLeftoverCopies();
  applyPendingRestore();
  const { dataDir } = await import("@/lib/paths");
  const { rmSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const note = join(dataDir(), "startup-error.txt");
  rmSync(note, { force: true });
  const { migrate } = await import("drizzle-orm/libsql/migrator");
  const { db, DB_FILE } = await import("@/db");
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
  } catch (err) {
    // Never repair or replace it unasked: say which file, and leave it exactly as it is.
    const message = `Dohoro could not open its database. Nothing has been changed.\n\nFile: ${DB_FILE}\n\nTo start again: quit Dohoro, move that file (and any file beside it whose name starts with it) somewhere safe, open Dohoro, then restore your latest backup.`;
    logError("The database could not be opened", err);
    writeFileSync(note, message);
    console.error(message);
    throw err;
  }
  // The desktop app asks before it quits (it cannot send a signal that works on Windows).
  const parent = (process as NodeJS.Process & { parentPort?: { on(event: "message", run: (e: { data?: unknown }) => void): void } }).parentPort;
  if (parent) {
    const { shutdown } = await import("@/lib/shutdown");
    parent.on("message", (e) => {
      if (e.data === "shutdown") void shutdown().catch((err) => logError("shutdown", err)).finally(() => process.exit(0));
    });
  }
  if (process.env.DONEONCE_KEY_STATE === "unreadable") {
    logError("vault", "The saved encryption key could not be read. It was left as it is; see Settings or TROUBLESHOOTING.md.");
  }
  // A crash can leave the browser's plain sign-in folder behind. Lock it again now.
  const { lockProfile } = await import("@/lib/profile-vault");
  lockProfile(dataDir("browser-profile"));
  const { recoverOutbox } = await import("@/lib/email/outbox");
  await recoverOutbox();
  const { reconcileInterruptedRuns } = await import("@/lib/runtime/runner");
  await reconcileInterruptedRuns();
  // Run from source: say how to sign in. The desktop app signs its own window in.
  if (!process.env.DONEONCE_TOKEN) {
    const { accessToken, tokenFile } = await import("@/lib/access");
    const key = accessToken();
    // The key itself only goes to a person's terminal, never into a redirected log.
    console.log(
      process.stdout.isTTY
        ? `\nSign in to Dohoro: http://127.0.0.1:${process.env.PORT ?? 3000}/?key=${key}\n`
        : `\nDohoro needs its access key to sign in. It is in ${tokenFile()}\n`,
    );
  }
  const { runDue } = await import("@/lib/schedule");
  setInterval(() => void runDue().catch((err) => logError("Repeat check failed", err)), 30_000).unref();
}
