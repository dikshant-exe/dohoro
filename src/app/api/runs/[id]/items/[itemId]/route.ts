import { NextResponse } from "next/server";
import { getRun, listBatchItems } from "@/lib/store";
import { retryItem } from "@/lib/runtime/runner";
import { jsonError, messageOf, readJson } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Retry only this item, and only if it is eligible (failed / interrupted / blocked-after-fix). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; itemId: string }> }) {
  const { id, itemId } = await ctx.params;
  let body: { action?: string };
  try {
    body = await readJson(req);
  } catch {
    body = {};
  }
  if ((body.action ?? "retry") !== "retry") return jsonError("Unsupported action");

  try {
    if ((await getRun(id))?.status === "cancelled") return jsonError("A cancelled run stays cancelled. Start a new run for these rows.", 409);
    const items = await listBatchItems(id);
    const item = items.find((i) => i.id === itemId);
    if (!item) return jsonError("Item not found", 404);
    const eligible = ["failed", "interrupted", "awaiting-review", "blocked", "cancelled"].includes(item.status);
    if (!eligible) {
      return jsonError(`Item status "${item.status}" cannot be rerun.`, 409, { status: item.status });
    }
    if (item.status === "blocked") {
      return jsonError(
        "This row is blocked by preflight validation. Fix the CSV data and re-import — rerunning would not change the input.",
        409,
      );
    }
    await retryItem(id, itemId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(messageOf(err), 500);
  }
}
