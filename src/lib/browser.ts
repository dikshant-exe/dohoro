import { chromium, type BrowserContext, type LaunchOptions } from "playwright";
import { runnerValue } from "@/lib/access";
import { dataDir } from "@/lib/paths";
import { checkRequest } from "@/lib/netpolicy";
import { startGuard } from "@/lib/netguard";
import { logError } from "@/lib/log";
import { lockProfileWhenClosed, stillSealed, unlockProfile } from "@/lib/profile-vault";

/** Prefer the Chrome or Edge already installed; fall back to Playwright's Chromium. */
const CHANNELS = process.env.DONEONCE_BROWSER ? [process.env.DONEONCE_BROWSER] : ["chrome", "msedge", "chromium"];
const headless = () => process.env.DONEONCE_HEADLESS === "1";
const args = ["--disable-dev-shm-usage", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])];

async function firstAvailable<T>(launch: (channel: LaunchOptions["channel"]) => Promise<T>): Promise<T> {
  let last: unknown;
  for (const channel of CHANNELS) {
    try {
      return await launch(channel === "chromium" ? undefined : channel);
    } catch (err) {
      last = err;
      if (!/not found|doesn't exist|is not installed/i.test(String(err))) break;
    }
  }
  throw new Error(`Could not open a browser. Install Google Chrome or Microsoft Edge. (${String(last).split("\n")[0]})`);
}

/**
 * Mark requests from an automation browser to this computer. The server only lets
 * them reach the sample portal (src/proxy.ts), so a workflow or a website can
 * never drive Dohoro itself, for example to approve its own actions.
 */
export async function fence(context: BrowserContext, allowedOrigins: readonly string[] = []) {
  const warned = new Set<string>();
  const refuse = (url: string, reason: string) => {
    const host = (() => { try { return new URL(url).host; } catch { return "?"; } })();
    if (!warned.has(host) && warned.size < 50) {
      warned.add(host);
      logError("Blocked a page request", `${reason}: ${host}`);
    }
  };
  // Every request the pages make, including redirects and subresources.
  await context.route(
    () => true,
    async (route) => {
      const url = route.request().url();
      const verdict = await checkRequest(url, allowedOrigins);
      if (!verdict.allow) {
        refuse(url, verdict.reason);
        return route.abort("blockedbyclient");
      }
      let local = false;
      try {
        local = LOCAL_HOST.test(new URL(url).hostname);
      } catch {
        /* checkRequest already accepted it */
      }
      if (!local) return route.continue();
      // A local page the workflow was allowed to use. Mark it as coming from the runner, so Dohoro's
      // own service only lets it reach the sample portal (src/proxy.ts).
      // Only our own service gets the runner's key, and the key only opens the sample portal.
      const own = new URL(url).port === process.env.PORT;
      const headers: Record<string, string> = { ...route.request().headers(), "x-doneonce-runner": own ? runnerValue() : "1" };
      await route.continue({ headers });
    },
  );
  // WebSockets are not covered by route(), so they are checked here.
  await context.routeWebSocket(/.*/, async (ws) => {
    const verdict = await checkRequest(ws.url(), allowedOrigins);
    if (verdict.allow) ws.connectToServer();
    else {
      refuse(ws.url(), verdict.reason);
      await ws.close({ code: 1008, reason: "blocked" });
    }
  });
}

/** A clean, invisible browser for the built-in sample portal. */
export async function launchClean(allowedOrigins: readonly string[] = []) {
  const guard = await startGuard(allowedOrigins);
  try {
    const browser = await firstAvailable((channel) => chromium.launch({ channel, headless: true, args, proxy: guard.proxy }));
    browser.on("disconnected", () => void guard.close());
    return browser;
  } catch (err) {
    await guard.close();
    throw err;
  }
}

// The saved profile (your sign-ins) can only be open once at a time.
const state = globalThis as typeof globalThis & { __donceProfile?: { owner: string; context: BrowserContext } | null; __donceLocking?: Promise<unknown> };

export const profileOwner = () => state.__donceProfile?.owner ?? null;

export async function openProfile(owner: string, allowedOrigins: readonly string[] = []): Promise<BrowserContext> {
  if (state.__donceProfile) {
    throw new Error(`The Dohoro browser is already in use (${state.__donceProfile.owner}). Close it or wait for it to finish.`);
  }
  const held = { owner, context: null as unknown as BrowserContext };
  const guard = await startGuard(allowedOrigins);
  state.__donceProfile = held;
  // The last session may still be encrypting its sign-ins. Never open a half-packed profile.
  await state.__donceLocking?.catch(() => {});
  try {
    // Opening an empty browser over sign-ins that could not be unpacked would overwrite them on close.
    if (!unlockProfile(dataDir("browser-profile")) && stillSealed(dataDir("browser-profile"))) {
      throw new Error("Your saved website sign-ins could not be unpacked, and were left as they are. Free some disk space and try again, or use Settings, Sign out of all websites, to start over.");
    }
    held.context = await firstAvailable((channel) =>
      chromium.launchPersistentContext(dataDir("browser-profile"), {
        channel,
        headless: headless(),
        // DONEONCE_DEBUG_PORT lets the tests drive this window. Never set by the app.
        args: process.env.DONEONCE_DEBUG_PORT ? [...args, `--remote-debugging-port=${process.env.DONEONCE_DEBUG_PORT}`] : args,
        viewport: null,
        acceptDownloads: true,
        // Every connection goes through the filtering proxy (src/lib/netguard.ts).
        proxy: guard.proxy,
        // A page must not keep a background script alive that could reach around the request policy.
        serviceWorkers: "block",
      }),
    );
  } catch (err) {
    state.__donceProfile = null;
    await guard.close();
    throw err;
  }
  await fence(held.context, allowedOrigins);
  held.context.on("close", () => {
    void guard.close();
    if (state.__donceProfile === held) state.__donceProfile = null;
    // Sign-ins are encrypted at rest whenever the browser is closed.
    if (!state.__donceProfile) state.__donceLocking = lockProfileWhenClosed(dataDir("browser-profile"));
  });
  return held.context;
}

export async function closeProfile(owner?: string) {
  const held = state.__donceProfile;
  if (!held || (owner && held.owner !== owner)) return;
  state.__donceProfile = null;
  await held.context?.close().catch(() => {});
}

const LOCAL_HOST = /^(127(\.\d+){3}|localhost|\[::1\]|0\.0\.0\.0)$/;
export const isLocalOrigin = (origin: string) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin);
