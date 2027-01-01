import { logError } from "@/lib/log";
import { closeProfile, openProfile } from "@/lib/browser";
import { friendlyError } from "@/lib/runtime/errors";
import { PAGE_SCRIPT } from "@/lib/recorder/page-script";
import { sanitizeEvent } from "@/lib/recorder/events";
import { appendEvents, getRecording } from "@/lib/store";

export function normaliseUrl(raw: string): string {
  const url = new URL(/^[a-z]+:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only http and https addresses can be opened.");
  return url.toString();
}

/** Open the Dohoro browser at a site and record what the user does there. */
export async function startWebRecording(recordingId: string, startUrl: string) {
  const context = await openProfile("teaching", [new URL(startUrl).origin]);
  try {
    let seq = 0;
    let queue = Promise.resolve();
    const push = (raw: unknown) => {
      const n = ++seq;
      queue = queue
        .then(async () => {
          const rec = await getRecording(recordingId);
          if (rec?.status !== "recording") return; // paused or stopped
          await appendEvents(recordingId, [sanitizeEvent({ ...(raw as object), seq: n, source: "browser" })]);
        })
        .catch((err) => logError("Could not store a recorded action", err));
    };
    await context.exposeBinding("__donceSend", ({ page, frame }, event) => {
      // Where it happened is what the browser says, never what the message claims.
      if (frame !== page.mainFrame()) return;
      const url = new URL(frame.url());
      push({ ...(event as object), origin: url.origin, url: url.href });
    });
    await context.addInitScript(PAGE_SCRIPT);
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
    push({ type: "navigate", origin: new URL(page.url()).origin, url: page.url(), ts: new Date().toISOString(), target: { tag: "document" } });
    return context;
  } catch (err) {
    await closeProfile("teaching");
    throw new Error(friendlyError(err));
  }
}
