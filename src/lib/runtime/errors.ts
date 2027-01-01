import { safeMessage } from "@/lib/safe-text";

/** Turn a browser library error into something a person can act on. */
export function friendlyError(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err)).replace(/\u001b\[[0-9;]*m/g, "").split("\nCall log:")[0]!.trim();
  if (/has been closed|Target closed|Browser closed/i.test(raw)) return "The browser window was closed during the run. Leave it open and run it again.";
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED/.test(raw)) return "The website could not be found. Check your internet connection and the address.";
  if (/ERR_CONNECTION|ERR_TIMED_OUT|ERR_ADDRESS/.test(raw)) return "The website did not answer. Check that it is up, then try again.";
  if (/ERR_CERT|ERR_SSL/.test(raw)) return "The website's security certificate was not accepted, so Dohoro did not continue.";
  if (/Timeout \d+ms exceeded/i.test(raw)) return "The page took too long to respond. Try again.";
  return safeMessage(raw.split("\n")[0]!.replace(/^(\w+\.)+\w+: /, "")).slice(0, 300);
}
