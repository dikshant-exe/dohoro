import { NextResponse } from "next/server";
import { closeProfile, openProfile, profileOwner } from "@/lib/browser";
import { dataDir } from "@/lib/paths";
import { forgetProfile } from "@/lib/profile-vault";
import { normaliseUrl } from "@/lib/recorder/web";
import { friendlyError } from "@/lib/runtime/errors";
import { jsonError, readJson } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ owner: profileOwner() });
}

/** Open the Dohoro browser to sign in, close it, or forget every website sign-in. */
export async function POST(req: Request) {
  const body = (await readJson(req).catch(() => null)) as { action?: string; url?: unknown } | null;
  if (!body) return jsonError("Invalid JSON body");
  const busy = () => profileOwner() && profileOwner() !== "signing in";

  try {
    if (body.action === "close" || body.action === "forget") {
      if (busy()) return jsonError("The browser is recording or running a workflow. Stop that first.", 409);
      await closeProfile("signing in");
      if (body.action === "forget") forgetProfile(dataDir("browser-profile"));
    } else {
      let url: string;
      try {
        url = normaliseUrl(typeof body.url === "string" ? body.url : "");
      } catch {
        return jsonError("That does not look like a website address.");
      }
      const context = await openProfile("signing in", [new URL(url).origin]);
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(url, { waitUntil: "domcontentloaded" });
    }
    return NextResponse.json({ owner: profileOwner() });
  } catch (err) {
    return jsonError(friendlyError(err), 409);
  }
}
