/** Create or upgrade the SQLite tables when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logError } = await import("@/lib/log");
  process.on("unhandledRejection", (err) => logError("Unhandled problem", err));
  process.on("uncaughtException", (err) => logError("Unexpected crash", err));
  // A restore chosen last time is swapped in now, before the database is opened.
  const { applyPendingRestore, removeLeftoverCopies } = await import("@/lib/restore");
  removeLeftoverCopies();
  applyPendingRestore();
  const { migrate } = await import("drizzle-orm/libsql/migrator");
  const { db } = await import("@/db");
  await migrate(db, { migrationsFolder: "drizzle" });
  // A crash can leave the browser's plain sign-in folder behind. Lock it again now.
  const { lockProfile } = await import("@/lib/profile-vault");
  const { dataDir } = await import("@/lib/paths");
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
