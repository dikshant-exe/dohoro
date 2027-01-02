# 0.8.7 hotfix record

**Not released and not release-ready.** Everything below ran on CI runners. Nothing ran on a real computer.

## Changes from `v0.8.6`

| File | Change |
|---|---|
| `electron/main.cjs` | `vault.key` is not saved before Electron's own key is on disk (Windows) |
| `package.json`, `package-lock.json`, `src/app/api/mcp/route.ts` | version 0.8.7 |
| `package-lock.json` | `ws` 8.23.2 to 8.23.4 |
| `.github/workflows/hotfix-checks.yml` | checks for this branch only; publishes nothing |

The release workflow is unchanged.

## Security advisory

`npm audit` rated `ws` 8.0.0 to 8.23.3 **high**, for two denial-of-service issues:
[GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w) (decompression not stopped after the size limit) and
[GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525) (frame parsing blocks the event loop). Both are fixed in 8.23.4.

`ws` is not a direct dependency. It comes only through `@libsql/client` 0.18.0, then `@libsql/hrana-client`, then
`@libsql/isomorphic-ws` (range `^8.13.0`). Those packages did not change. The client uses it for remote databases;
Dohoro opens a local file, so by reading the code the affected parsing was not reachable.

## Test results (commit `1ff7417`, [run](https://github.com/dikshant-exe/dohoro/actions/runs/53166385073))

| Check | Result |
|---|---|
| Full suite: Linux, macOS Apple Silicon, macOS Intel | passed |
| Full suite: Windows | **failed**: 4 backup tests; the other 159 pass |
| Build and start: all four platforms | passed |
| `npm audit --omit=dev` | no known advisories |
| Released 0.8.6, forced closed after first launch | 0 of 8 kept the key |
| This branch, same test | 8 of 8 kept the key |
| Healthy 0.8.6 upgraded | key, AI key, mail password, sign-in, workflow, run history, do-not-email list preserved |
| Affected 0.8.6 upgraded | not repaired; renaming `vault.key` restores protection |
| Database tests repeated under a debugger | 1 access violation |

## Unresolved

**Restoring a backup fails on Windows.** `stageRestore` cannot delete or rename the database it has just checked
(`EBUSY`, `EPERM`). A valid backup is affected too. `v0.8.6` fails the same 4 tests, and this branch does not change
`src/lib/backup.ts`. From the code, the failure happens before current data is touched. Not tried in the installed app.

**Database library crash.** An access violation inside `@libsql/win32-x64-msvc` 0.5.29 while Node was shutting down,
once on shard 1, run 72. No other crash was seen in the repeats, which all had the 4 backup failures above, so they
are not a clean measure of how often it happens. Same crash site as on `release/dohoro-v1`.
Upstream: [libsql-js#231](https://github.com/tursodatabase/libsql-js/issues/231). Not fixed.

**macOS signature does not verify** on either build. **Installers are unsigned.**

**Development tools** still have `npm audit` findings (17: 12 moderate, 5 high). They were not updated.

**Carried over from 0.8.6:** sign-ins stay unencrypted if you quit with the Dohoro browser open, and the app gives an
affected user no recovery steps.

## CI notes

The Mac jobs add the `127.0.0.2` loopback address, which two test files need. Without it `site` and `safety` failed on
both `v0.8.6` and this branch. No test was changed. The `v0.8.6` comparison on Apple Silicon did not get a runner in
the last run.
