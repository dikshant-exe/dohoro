import { NextResponse } from "next/server";
import { createBackup, stageRestore, LIMITS } from "@/lib/backup";
import { restorePending } from "@/lib/restore";
import { jsonError, messageOf } from "@/lib/api";

export const dynamic = "force-dynamic";
const MAX = LIMITS.packed;

/** Download a backup of workflows, history, emails and uploaded files. No passwords or sign-ins. */
export async function GET() {
  try {
    const file = await createBackup();
    return new NextResponse(file as Buffer<ArrayBuffer>, {
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename="dohoro-backup-${new Date().toISOString().slice(0, 10)}.dohoro-backup"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return jsonError(messageOf(err), 500);
  }
}

/** Check an uploaded backup and set it aside. It takes effect after Dohoro restarts. */
export async function POST(req: Request) {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX) return jsonError("That file is too large to be a Dohoro backup.", 413);
  try {
    // Read at most MAX bytes: the Content-Length header is not trusted.
    const chunks: Buffer[] = [];
    let total = 0;
    const reader = req.body?.getReader();
    if (!reader) return jsonError("No file was sent.", 400);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX) {
        await reader.cancel();
        return jsonError("That file is too large to be a Dohoro backup.", 413);
      }
      chunks.push(Buffer.from(value));
    }
    const body = Buffer.concat(chunks);
    chunks.length = 0;
    if (body.length > MAX) return jsonError("That file is too large to be a Dohoro backup.", 413);
    const found = await stageRestore(body, new URL(`http://${req.headers.get("host")}`).port);
    return NextResponse.json({ ok: true, ...found, restartNeeded: true, pending: restorePending() });
  } catch (err) {
    return jsonError(messageOf(err), 422);
  }
}
