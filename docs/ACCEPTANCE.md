# Acceptance checklist, version 0.9.0

"Verified" means an automated test or a check run here. It does not mean verified with real services or real installed apps.

| Area | State | Evidence or what is missing |
| --- | --- | --- |
| Teach, compile, edit, save a workflow | Verified | `test:all`: end-to-end and screen tests against the sample portal |
| Single and CSV runs, run states | Verified | End-to-end, approval and unit tests; 5,000 rows stored in a test |
| Approve, edit, reject | Verified | Approval, safety and screen tests |
| Page-change repair | Verified | Screen test picks a replacement and the run finishes |
| Email | Partly | Local test server only. No real provider |
| AI help | Partly | Stand-in service only. No real provider |
| MCP | Partly | Scripted requests only. No real MCP client program |
| Backup and restore | Partly | Automated tests. Not tried on an installed app or across versions |
| Desktop packages | Partly | CI builds and starts them. Nobody has installed one by hand; unsigned |
| Redesigned screens at desktop and mobile widths | Verified by eye | Tablet and wide sizes checked for overflow only |
| Accessibility | Partly | Automated checks. No screen-reader session |
| Website | Verified locally | Served under `/dohoro/`: no overflow, broken images or missing files. Not deployed |
| Security | Partly | Tests and code review. No independent audit or penetration test |
| Performance | Not measured | No load or memory measurements |

## Test results

`npm run test:all`: 270 of 270 passed, 0 failed, 0 skipped, 0 cancelled. Lint: 0 errors, 1 older warning.
`npm audit --omit=dev`: 0 vulnerabilities. The full audit, including build and development tools, still lists
findings whose offered fixes are major version changes; none of those were applied.

For CI results, see the checks on pull request #8.

## Still open

- Restore that fails part-way through moving files keeps a copy of the old data but does not put it back by itself.
- Owner actions: real mail, AI, website and MCP client tests; installed-app tests on real machines;
  signing and notarization; GitHub Pages; legal review. See `EXTERNAL_VERIFICATION.md`.
- When 0.9.0 is released, remove the "not released yet" notes on the website and in the README.
