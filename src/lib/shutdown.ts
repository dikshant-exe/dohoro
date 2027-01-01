import { db } from "@/db";
import { closeProfileAndLock } from "@/lib/browser";

/**
 * Dohoro is quitting. The database closes first, so work cut off by the browser closing is not
 * recorded as a failure: at the next start it shows as interrupted and can be resumed. Then the
 * browser closes and its sign-ins are encrypted.
 */
export async function shutdown() {
  db.$client.close();
  await closeProfileAndLock();
}
