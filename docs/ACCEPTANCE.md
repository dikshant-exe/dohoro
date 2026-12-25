# Acceptance checklist, version 0.9.0

"Verified" means an automated test or a check run here. It does not mean verified with real services or real installed apps.

| Area | State | Evidence or what is missing |
| --- | --- | --- |
| Teach, compile, edit, save a workflow | Verified | `test:all`: end-to-end and screen tests against the sample portal |
| Single and CSV runs, run states, pause and cancel | Verified | End-to-end, approval and unit tests, including cancel while a row is running; 5,000 rows stored in a test |
| Approve, edit, reject | Verified | Approval, safety and screen tests |
| Page-change repair | Verified | Screen test picks a replacement and the run finishes |
| Email | Partly | Local test server only. No real provider |
| AI help | Partly | Stand-in service only. No real provider |
| MCP | Partly | Tests use the official MCP SDK client and scripted requests. Not tried with a desktop assistant or other end-user client |
| Backup and restore | Partly | Automated tests. Data from 0.8.6 opened in 0.9.0 (run from source). Restore not tried on an installed app |
| Desktop packages | Partly | CI builds and starts them and checks they refuse unsigned requests. Nobody has installed one by hand; unsigned |
| Redesigned screens, empty and load-failure states | Verified | Screen tests; screenshots at phone, tablet, desktop and wide sizes looked at by eye |
| Accessibility | Partly | Automated checks. No screen-reader session |
| Website | Verified locally | Served under `/dohoro/`: no overflow, broken images or missing files. Not deployed |
| Security | Partly | Tests and code review. No independent audit or penetration test |
| Performance | Partly | Measured in a Linux build sandbox (below). Not on real desktops, and no long-running soak test |

## Performance measurements

Linux sandbox, production build, not a user's computer.

- Server memory: 213 MB idle, 260 MB after creating a 5,000-row run.
- Checking a 5,000-row file: 78 ms. Creating its run: 395 ms. The page listed all rows in 1.2 s.
- With 45,000 stored steps, loading one row's steps takes about 1 ms. Loading all of them, as the app did
  before, took about 0.5 s and 19 MB, and happened several times per row.
- Very long runs are still slow by nature: rows run one at a time in one browser.

## Test results

`npm run test:all`: 292 of 292 passed, 0 failed, 0 skipped, 0 cancelled. Lint: 0 errors, 1 older warning.
`npm audit`: 0 vulnerabilities, including build and development tools.
Upgrade check, 2026-12-25, done by hand once: a workflow, a 6-row run and 3 drafts made by 0.8.6 opened in
0.9.0 with the same counts, and one of those drafts was approved and delivered to the sample mailbox.

For CI results, see the checks on pull request #8.

## Known limits

- Dohoro is for one person on one computer. It has no user accounts, so there is no separation between users
  beyond the separate rights of each agent key.
- Very large runs show only failed and selected rows' steps in the timeline.

## Still open

- Owner actions: real mail, AI, website and MCP client tests; installed-app tests on real machines;
  signing and notarization; GitHub Pages; legal review. See `EXTERNAL_VERIFICATION.md`.
- When 0.9.0 is released, remove the "not released yet" notes on the website and in the README.
