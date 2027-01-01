import { NextResponse } from "next/server";
import { getRun, listBatchItems } from "@/lib/store";
import { retryItems } from "@/lib/runtime/runner";
import { jsonError, messageOf, readJson } from "@/lib/api";

export const dynamic = "force-dynamic";

const RERUNNABLE = new Set(["failed", "interrupted", "awaiting-review", "cancelled"]);

/**
 * Rerun the rows you pick. Rows that would not change by running again (blocked by
 * their data, already done, unknown) are left alone and listed in "skipped" with a reason.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { itemIds?: unknown };
  try {
    body = await readJson(req);
  } catch {
    return jsonError("Invalid JSON body");
  }
  const ids = Array.isArray(body.itemIds) ? body.itemIds.filter((x): x is string => typeof x === "string") : [];
  if (!ids.length) return jsonError("Pick at least one row.", 400);
  if (ids.length > 500) return jsonError("Pick at most 500 rows at a time.", 400);
  try {
    if ((await getRun(id))?.status === "cancelled") return jsonError("A cancelled run stays cancelled. Start a new run for these rows.", 409);
    const items = await listBatchItems(id);
    const byId = new Map(items.map((i) => [i.id, i]));
    const run: string[] = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const itemId of new Set(ids)) {
      const item = byId.get(itemId);
      if (!item) skipped.push({ id: itemId, reason: "No such row." });
      else if (item.status === "blocked") skipped.push({ id: itemId, reason: "Blocked by its data. Fix the file and import it again." });
      else if (!RERUNNABLE.has(item.status)) skipped.push({ id: itemId, reason: `Already "${item.status}", so there is nothing to rerun.` });
      else run.push(itemId);
    }
    if (run.length) await retryItems(id, run);
    return NextResponse.json({ ok: true, rerun: run, skipped });
  } catch (err) {
    return jsonError(messageOf(err), 500);
  }
}
