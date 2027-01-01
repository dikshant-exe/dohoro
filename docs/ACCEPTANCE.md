# Acceptance checklist, version 0.9.0

"Verified" means an automated test or a check run here. It does not mean verified with real services or real installed apps.

| Area | State | Evidence or what is missing |
| --- | --- | --- |
| Teach, compile, edit, save a workflow | Verified | `test:all`: end-to-end and screen tests against the sample portal |
| Single and CSV runs, run states, pause and cancel | Verified | End-to-end, approval and unit tests, including cancel while a row is running; 5,000 rows stored in a test |
| Approve, edit, reject | Verified | Approval, safety and screen tests |
| Page-change repair | Verified | Screen test picks a replacement and the run finishes |
| Email | Partly | Local test server only. No real provider. Outlook.com, Hotmail and Live cannot work (Microsoft requires OAuth) |
| AI help | Partly | Stand-in service only. No real provider |
| MCP | Partly | Tests use the official MCP SDK client and scripted requests; `mcp-remote` 0.20.0 also connected and prepared a run. Not tried with a desktop assistant or other end-user app |
| Backup and restore | Partly | Automated tests, including refusal of unusable databases, an interrupted restore and restore across a real restart; packaged app restores in CI. Not done by a person on an installed app |
| Interrupted runs and sessions | Verified | Server killed mid-run, resumed, one draft per row; session survives restart; replacing the key signs everyone out |
| Desktop packages | Partly | CI builds them, starts them, and on each system runs a first-use journey (two-row run, backup, restore, close while starting). Installers themselves are never run; unsigned. On some Linux systems the AppImage runs without Electron's sandbox |
| Redesigned screens, empty and load-failure states | Verified | Screen tests; screenshots at phone, tablet, desktop and wide sizes looked at by eye |
| Accessibility | Partly | Automated WCAG A/AA checks on empty and data-filled pages at 1280 and 320 px, light and dark. No screen-reader session |
| Website | Verified locally | Served under `/dohoro/`: no overflow, broken images or missing files. Not deployed |
| Security | Partly | Tests and code review. No independent audit or penetration test |
| Performance | Partly | Measured in a Linux build sandbox (below). Not on real desktops; soak tests are short (hundreds of rows) |

## Performance measurements

Linux sandbox, production build, not a user's computer.

- Server memory: 213 MB idle, 260 MB after creating a 5,000-row run.
- Checking a 5,000-row file: 78 ms. Creating its run: 395 ms. The page listed all rows in 1.2 s.
- With 45,000 stored steps, loading one row's steps takes about 1 ms. Loading all of them, as the app did
  before, took about 0.5 s and 19 MB, and happened several times per row.
- Long list, 500 rows, before the 50-row browser restart: server 271 to 938 MB, browser 676 to about 1,880 MB.
- 350 rows after that change: browser stayed between 510 and 860 MB.
- Three 200-row runs back to back on one server: server memory after each run 608, 612 and 617 MB, from 218 MB
  at start. It levels off near 600 MB and does not return to the starting figure. Longer periods were not measured.
- 2026-12-27, five 200-row runs back to back: 215 MB at start, then 589, 592, 591, 678 and 712 MB after each run.
- The same, with a garbage collection forced every 20 seconds (test only): 209 MB at start, then 383, 385, 385,
  391 and 392 MB. The JavaScript heap rose and fell without growing. So the larger figures above are memory Node
  had not yet reclaimed, not data being kept. The app does not force collection. Not measured beyond 1,000 rows,
  and not on Windows or macOS.
- Very long runs are still slow by nature: rows run one at a time in one browser.

- 2026-12-29, backup and check of the backup, incompressible attachments, one fresh process per step. Figures are
  peak memory of the test process, not of the whole server:

  | Backup | Make | Check |
  | --- | --- | --- |
  | 1 MB | 42 ms, 118 MB | 54 ms, 121 MB |
  | 40 MB | 0.9 s, 221 MB | 0.3 s, 193 MB |
  | 140 MB | 3.3 s, 421 MB | 1.0 s, 302 MB |

  About 400 MB of attachments was refused as too large (peak 339 MB).
- 2026-12-29, 25 backup, restore and restart cycles with 3,000 workflows: same counts, database check "ok",
  test file intact. Each restore keeps a full copy of the earlier data, so disk use grows until those are deleted.
- 2026-12-29, 400 randomly damaged databases inside well-formed backups: 99 refused, 301 accepted, no staging
  folders left behind. An accepted one passed SQLite's checks and the app's value checks; this does not show that
  its contents are unchanged. Accidental damage to a backup file is caught by its compression checksum.
- 2026-12-28, two 200-row runs: server 216 MB at start, then 463 and 537 MB. No worse than the figures above.

## Test results

Code at commit `4e587b5`; later commits change documentation only.

- Local Linux, 2026-12-30: `npm run test:all` 352 of 352 passed, 0 failed, 0 skipped, 0 cancelled.
- CI, pull request run: every job passed. Linux 352 of 352; Windows platform job 226 of 226; macOS platform job
  232 of 232; browser jobs 26 of 26 each; installers built on Windows, both Mac types and Linux, each packaged app
  ran the first-use journey, and both Mac apps passed `codesign --verify`. In the push run for the same commit the
  macOS platform job was cancelled and every other job passed.
- Quitting with the Dohoro browser open left only encrypted sign-ins on the Windows, Apple chip and Intel runners.
  The Linux runner has no key store. **On the previous commit one Windows build failed this check** (see
  `SECURITY_AUDIT.md`); the cause is not known.
- 2026-12-30, commit `a8ca021`: Windows quit loop 320 of 320 rounds; push CI 12 of 12 jobs passed. The pull request
  run did not pass (one crashed test process, see `RELEASE_BLOCKERS.md`).
- Upgrade check, 2026-12-28, from source: data made by 0.8.6 (`main`) opened unchanged in 0.9.0, and a 0.8.6
  backup restored. 0.8.6 could also still open the data afterwards. Not repeated after the later restore changes.

For later CI results, see the checks on pull request #8.

## Readiness estimate

**71%, unchanged.** This is a judgement, not a measurement or a formula. An earlier 2026-12-28 pass fixed 22 more defects, several of which could lose data or send an email that should not have gone. That makes the app better, and also shows that earlier passes missed serious problems, so more may exist. The areas above marked "Partly" for
real providers, real clients, installed apps, signing and review have not moved, because none of the external
checks has been run. Engineering fixes in this pass do not replace them. Read the table rather than the number.

## Known limits

- Dohoro is for one person on one computer. It has no user accounts, so there is no separation between users
  beyond the separate rights of each agent key.
- Very large runs show only failed and selected rows' steps in the timeline.

## Still open

- Owner actions: real mail, AI, website and MCP client tests; installed-app tests on real machines;
  signing and notarization; GitHub Pages; legal review. See `EXTERNAL_VERIFICATION.md`.
- When 0.9.0 is released, remove the "not released yet" notes on the website and in the README.
