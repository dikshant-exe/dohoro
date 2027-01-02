/** A Dohoro start, as far as a waiting restore is concerned: nothing has the database open yet. */
import { applyPendingRestore } from "../../src/lib/restore";

process.exit(applyPendingRestore() ? 0 : 1);
