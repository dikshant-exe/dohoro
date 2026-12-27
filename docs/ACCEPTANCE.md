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
| MCP | Partly | Tests use the official MCP SDK client and scripted requests. Not tried with a desktop assistant or other end-user client |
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

## Test results

Code at commit `cca0864`; later commits change documentation only.

- Local Linux, 2026-12-27: `npm run test:all` 316 of 316 passed, 0 failed, 0 skipped, 0 cancelled. Type check clean.
  Lint: 0 errors, 1 older warning (`settings/page.tsx`, hook dependency). `npm audit` and `npm audit --omit=dev`:
  0 vulnerabilities.
- CI, both runs: every job passed. Linux 316 of 316; Windows and macOS platform jobs 185 of 185 each, 0 skipped.
  Installers built on Windows, both Mac types and Linux, and each packaged app ran the first-use journey.
- Local Linux AppImage built; the packaged first-use journey passed.
- Upgrade check, 2026-12-25, done once from source, before this pass: 0.8.6 data opened in 0.9.0 with the same counts.

For later CI results, see the checks on pull request #8.

## Readiness estimate

**71%, unchanged.** This is a judgement, not a measurement or a formula. The 2026-12-27 pass closed real defects, but a fresh reviewer also found five security problems that earlier passes had missed, so more may exist. The areas above marked "Partly" for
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
