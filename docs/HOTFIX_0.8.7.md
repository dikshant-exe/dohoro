# 0.8.7 hotfix record

**Not released and not release-ready.** Everything below ran on CI runners. Nothing ran on a real computer.

## Changes from `v0.8.6`

| File | Change |
|---|---|
| `electron/main.cjs` | `vault.key` is not saved before Electron's own key is on disk (Windows) |
| `package.json`, `package-lock.json`, `src/app/api/mcp/route.ts` | version 0.8.7 |
| `package-lock.json` | `ws` 8.23.2 to 8.23.4 |
| `src/lib/backup.ts` | the uploaded database is checked with `node:sqlite` |
| `src/lib/restore.ts` | a restore that fails part-way puts your files back (from `release/dohoro-v1`) |
| `tests/backup.test.ts`, `tests/fixtures/apply-restore.ts` | regression tests |
| `scripts/restore-check.mjs`, `scripts/libsql-exit-repro.mjs`, `.github/workflows/hotfix-checks.yml` | checks for this branch only; publish nothing |

The release workflow is unchanged.

## Backup restore on Windows

**Cause.** `@libsql/client` 0.18.0 (`libsql` 0.5.29) returns from `close()` with the file still open, until garbage
collection. Seen directly on Linux in `/proc/self/fd`, even when no query had run; `node:sqlite` closes at once.
`stageRestore` checked the uploaded database with libsql and then renamed its folder, which Windows refuses for an open
file. So no backup could be restored on Windows with 0.8.6.

**Also fixed.** In 0.8.6, applying a restore moved your uploaded files away first and did not put them back if a later
step failed. It now copies the staged files, swaps the database last and undoes the earlier steps on failure. The safety
copy also includes the database's journal and log files.

**Tests.** The existing assertions are kept. They now apply a restore in a new process, as the app does at start, and
open files with `node:sqlite`. New: the checked database is released; a second upload replaces the first; a refused
upload keeps the waiting one; no working files are left; a failed apply changes nothing; and, on Windows only, a database
held by another program is left alone. Against the old code, the release and failed-apply tests fail on Linux.

## Security advisory

`npm audit` rated `ws` 8.0.0 to 8.23.3 **high**, for two denial-of-service issues:
[GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w) (decompression not stopped after the size limit) and
[GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525) (frame parsing blocks the event loop). Both are fixed in 8.23.4.

`ws` is not a direct dependency. It comes only through `@libsql/client` 0.18.0, then `@libsql/hrana-client`, then
`@libsql/isomorphic-ws` (range `^8.13.0`). Those packages did not change. The client uses it for remote databases;
Dohoro opens a local file, so by reading the code the affected parsing was not reachable.

## Test results (commit `ee9ecd6`, [run](https://github.com/dikshant-exe/dohoro/actions/runs/53271520021))

21 of 22 jobs passed. The one failure is the comparison job for released `v0.8.6` on Windows (4 backup tests), so the
run as a whole shows as failed.

| Check | Result |
|---|---|
| Full suite, Windows | 167 passed, 0 failed, 0 skipped |
| Full suite, Linux, macOS Apple Silicon, macOS Intel | 166 passed, 0 failed, 1 skipped (the Windows-only test) |
| Build and start: all four platforms | passed |
| `npm audit --omit=dev` | no known advisories |
| Released 0.8.6, forced closed after first launch | 0 of 8 kept the key |
| This branch, same test | 8 of 8 kept the key |
| Healthy 0.8.6 upgraded | key, AI key, mail password, sign-in, workflow, run history, do-not-email list preserved |
| Affected 0.8.6 upgraded | not repaired; renaming `vault.key` restores protection |
| Released 0.8.6 installed, restore a backup | refused (`EPERM`), data unchanged |
| This branch installed, back up, restore, restart twice | passed; replaced data kept |

## Unresolved

**Database library crash.** An access violation inside `@libsql/win32-x64-msvc` while Node shuts down. **Not fixed.**
It was seen once on this branch (commit `6ebbc39`, with the failing backup tests) and several times on
`release/dohoro-v1`. In the run above it did not occur: 400 repeats of the database tests under a debugger, and 1,500
runs of a small script using only the library. The script therefore does not reproduce it. It is intermittent, so these
zeros do not show it is gone. Upstream: [libsql-js#231](https://github.com/tursodatabase/libsql-js/issues/231).

**A failed restore is not shown in the app.** If applying it fails at start, your data stays as it was, the restore
waits for the next start, and only `data/logs/app.log` says why.

**A scanner could still block staging.** The folder rename has no retry. Not seen in CI. If it fails, an earlier
waiting restore is already gone; current data is not touched.

**macOS signature does not verify** on either build. **Installers are unsigned.**

**Development tools** still have `npm audit` findings (17: 12 moderate, 5 high). They were not updated.

**Carried over from 0.8.6:** sign-ins stay unencrypted if you quit with the Dohoro browser open, and the app gives an
affected user no recovery steps.

## CI notes

The Mac jobs add the `127.0.0.2` loopback address, which two test files need. Without it `site` and `safety` failed on
both `v0.8.6` and this branch. No test was changed. The `v0.8.6` comparison on Apple Silicon did not get a runner in
the last run.
