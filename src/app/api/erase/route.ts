import { readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db, DB_FILE } from "@/db";
import { mailboxMessages, outbox, recordings, runs, workflows } from "@/db/schema";
import { tokenFile } from "@/lib/access";
import { jsonError, readJson } from "@/lib/api";
import { closeProfile, profileOwner } from "@/lib/browser";
import { logError } from "@/lib/log";
import { dataDir } from "@/lib/paths";
import { isRunActive } from "@/lib/runtime/runner";
import { readSettings, writeSettings } from "@/lib/settings";
import { listRuns } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Remove everything the app has saved. Only the record that you agreed to the terms stays. */
export async function POST(req: Request) {
  const body = (await readJson(req).catch(() => null)) as { confirm?: unknown } | null;
  if (body?.confirm !== "ERASE") return jsonError("Type ERASE to confirm.");
  const owner = profileOwner();
  if ((owner && owner !== "signing in") || (await listRuns(200)).some((r) => isRunActive(r.id)) || (await db.select().from(outbox)).some((m) => m.status === "sending")) {
    return jsonError("Something is recording, running or sending. Stop it first.", 409);
  }
  await closeProfile("signing in");

  await db.run(sql`PRAGMA secure_delete = ON`);
  for (const table of [runs, workflows, recordings, mailboxMessages, outbox]) await db.delete(table);
  await db.run(sql`VACUUM`);

  const { acceptedTerms } = readSettings();
  // Sign-ins, added files, run evidence, settings, and any copy of the database. The database
  // itself stays, now empty, and so does the sign-in key, so you are not locked out.
  const keep = new Set([...["", "-wal", "-shm", "-journal"].map((s) => basename(DB_FILE) + s), basename(tokenFile())]);
  let held = 0;
  for (const name of readdirSync(dataDir())) {
    if (keep.has(name)) continue;
    try {
      rmSync(join(dataDir(), name), { recursive: true, force: true, maxRetries: 5 });
    } catch (err) {
      held++;
      logError("erase", err);
    }
  }
  writeSettings({ acceptedTerms });
  // Windows can keep a file locked for a while. Never say everything is gone when it is not.
  if (held) return jsonError("Most of your data was erased, but some files are still in use. Quit Dohoro, open it again and erase once more.", 409);
  return NextResponse.json({ erased: true });
}
