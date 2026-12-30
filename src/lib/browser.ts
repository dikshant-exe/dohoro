import { chromium, type BrowserContext, type LaunchOptions } from "playwright";
import { runnerValue } from "@/lib/access";
import { join } from "node:path";
import { dataDir } from "@/lib/paths";
import { checkRequest } from "@/lib/netpolicy";
import { startGuard } from "@/lib/netguard";
import { logError } from "@/lib/log";
import { lockProfileWhenClosed, profileState, stillSealed, unlockProfile } from "@/lib/profile-vault";
import { vaultState } from "@/lib/vault";

/** Prefer the Chrome or Edge already installed; fall back to Playwright's Chromium. */
const CHANNELS = process.env.DONEONCE_BROWSER ? [process.env.DONEONCE_BROWSER] : ["chrome", "msedge", "chromium"];
const headless = () => process.env.DONEONCE_HEADLESS === "1";
const args = ["--disable-dev-shm-usage", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])];

/**
 * The environment a browser is started with: everything except Dohoro's own settings. Those hold the
 * key that unlocks saved passwords and the access token, and no web page's process needs either.
 */
const browserEnv = () => Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && !/^DONEONCE_/i.test(e[0])));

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
    const browser = await firstAvailable((channel) => chromium.launch({ channel, headless: true, args, proxy: guard.proxy, env: browserEnv() }));
    browser.on("disconnected", () => void guard.close());
    return browser;
  } catch (err) {
    await guard.close();
    throw err;
  }
}

// The saved profile (your sign-ins) can only be open once at a time.
const state = globalThis as typeof globalThis & { __donceProfile?: { owner: string; context: BrowserContext } | null; __donceLocking?: Promise<unknown>; __donceOpening?: Promise<void> };

export const profileOwner = () => state.__donceProfile?.owner ?? null;

export async function openProfile(owner: string, allowedOrigins: readonly string[] = []): Promise<BrowserContext> {
  if (state.__donceProfile) {
    throw new Error(`The Dohoro browser is already in use (${state.__donceProfile.owner}). Close it or wait for it to finish.`);
  }
  const held = { owner, context: null as unknown as BrowserContext };
  // Claimed before the first wait, so two requests at once cannot both get through.
  state.__donceProfile = held;
  let opened = () => {};
  state.__donceOpening = new Promise<void>((r) => (opened = r));
  let guard: Awaited<ReturnType<typeof startGuard>> | undefined;
  try {
    guard = await startGuard(allowedOrigins);
    // The last session may still be encrypting its sign-ins. Never open a half-packed profile.
    await state.__donceLocking?.catch(() => {});
    // Opening an empty browser over sign-ins that could not be unpacked would overwrite them on close.
    if (!unlockProfile(dataDir("browser-profile")) && stillSealed(dataDir("browser-profile"))) {
      throw new Error("Your saved website sign-ins could not be unpacked, and were left as they are. Unlock your computer's keychain or keyring, or free some disk space, then restart Dohoro and try again, or use Settings, Sign out of all websites, to start over.");
    }
    held.context = await firstAvailable((channel) =>
      chromium.launchPersistentContext(dataDir("browser-profile"), {
        channel,
        headless: headless(),
        env: browserEnv(),
        // DONEONCE_DEBUG_PORT lets the tests drive this window. Never set by the app.
        args: process.env.DONEONCE_DEBUG_PORT ? [...args, `--remote-debugging-port=${process.env.DONEONCE_DEBUG_PORT}`] : args,
        viewport: null,
        acceptDownloads: true,
        // Every connection goes through the filtering proxy (src/lib/netguard.ts).
        proxy: guard!.proxy,
        // A page must not keep a background script alive that could reach around the request policy.
        serviceWorkers: "block",
      }),
    );
    const context = held.context;
    context.on("close", () => {
      void guard!.close();
      if (state.__donceProfile === held) state.__donceProfile = null;
      // Sign-ins are encrypted at rest whenever the browser is closed.
      if (!state.__donceProfile) state.__donceLocking = lockProfileWhenClosed(dataDir("browser-profile"));
    });
    // Stop or Discard pressed while it was still starting: there was nothing to close then.
    if (state.__donceProfile !== held) {
      await context.close().catch(() => {});
      throw new Error("The Dohoro browser was closed while it was opening.");
    }
    await fence(context, allowedOrigins);
    return context;
  } catch (err) {
    if (state.__donceProfile === held) state.__donceProfile = null;
    await guard?.close();
    throw err;
  } finally {
    opened();
  }
}

/** For quitting: close the browser, including one still starting, and wait until sign-ins are encrypted. */
export async function closeProfileAndLock() {
  await closeProfile();
  await state.__donceOpening;
  await state.__donceLocking?.catch(() => {});
  // The browser's "closed" event is what starts encrypting. If closing failed it never came, and if
  // encrypting failed this is one more attempt before the app goes.
  // Named without dataDir("browser-profile"), which would bring the removed folder back as an empty one.
  const profile = join(dataDir(), "browser-profile");
  if (profileState(profile) === "plain" && vaultState().protected) await lockProfileWhenClosed(profile);
}

export async function closeProfile(owner?: string) {
  const held = state.__donceProfile;
  if (!held || (owner && held.owner !== owner)) return;
  state.__donceProfile = null;
  await held.context?.close().catch(() => {});
}

const LOCAL_HOST = /^(127(\.\d+){3}|localhost|\[::1\]|0\.0\.0\.0)$/;
export const isLocalOrigin = (origin: string) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin);
