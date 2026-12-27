# 1.0.0 release verification

> **Historical page.** It describes an earlier stage and is not updated. Current state: [ACCEPTANCE.md](ACCEPTANCE.md).

**Verdict: Dohoro is not ready to be called 1.0.0.** The software itself passes every automated check available here, but several acceptance criteria can only be met with real accounts, real hardware or paid certificates, and none of that has happened. Calling it 1.0.0 now would claim more than has been verified. The version on this branch is already **0.9.0 (release candidate)**. 1.0.0 should follow only after the owner steps in `RELEASE_CHECKLIST.md`.

Version under test: 0.9.0 (release candidate). Branch: `release/dohoro-v1`, from `main` at v0.8.6. Pull request: #8 (draft). Nothing has been merged to `main` or published from this branch.

## Results actually obtained on this branch

| Check | Result |
|---|---|
| `npm run test:all` (type check, lint, unit, security, backup, MCP, import/export, email, errors, hostile, downloads, browser engine, accessibility, UI, schedule, end to end) | 14 groups run, **167 tests passed, 0 failed** (sum of each group's `# pass` line; every group reported `# fail 0`) |
| Type check (`tsc --noEmit`) | Clean |
| Lint | 0 errors, 1 warning (`react-hooks/exhaustive-deps` in `src/app/settings/page.tsx`) |
| Production build | Succeeded (part of `test:all`) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` (including build tools) | 2 moderate advisories in `esbuild` (via `drizzle-kit`) and `glob` (via `electron-builder`); not shipped; fixes are breaking upgrades, not applied |
| Packaging on this branch | Built by the new CI workflow on GitHub runners (Windows, macOS Apple Silicon, macOS Intel, Linux). See the CI section below for the latest result. Nobody has installed or used a built copy by hand. |

## Acceptance criteria

| # | Criterion | Status | Evidence / gap |
|---|---|---|---|
| 1 | Core recording works | Met on test sites | `extension`, `e2e`. Real sites untested. |
| 2 | Compilation reliable | Met on test sites | `unit`, `e2e`. |
| 3 | Single execution works | Met on test sites | `e2e`, `engine`. |
| 4 | CSV execution works | Met | `e2e`, `errors`; 5000-row storage bug found and fixed in this pass. |
| 5 | Failure handling understandable | Met | `engine`, `errors`, failed-row rerun test. |
| 6 | Interrupted execution safe | Met at database level | Not tested by killing an installed app. |
| 7 | Approval enforced | Met | `safety`, `email`, `mcp`. |
| 8 | Duplicate consequential actions prevented where possible | Met | Uncertain sends are never retried. Exactly-once delivery is not promised. |
| 9 | Security boundaries tested | Met | `strict`, `hostile`, `mcp`, `backup`; see `SECURITY_AUDIT.md`. |
| 10 | MCP cannot bypass authorization | Met in tests | No real MCP client. |
| 11 | AI accurately represented | Met in docs | Never run against a real provider; docs say so. |
| 12 | Email accurately represented | Met in docs | Never sent through a real provider; docs say so. |
| 13 | Database persistence reliable | Met | Reopen and older-version restore tests. |
| 14 | Backup and recovery work as documented | Met | `backup`. Backups and the database are not encrypted (documented). |
| 15 | UI coherent and polished | Partly verified | Accessibility scan and UI tests pass. No user testing, no review by a designer. |
| 16 | Production builds succeed | Met | Build step of `test:all`. |
| 17 | Automated tests pass | Met | 260 of 260 (full `test:all`, type check, lint, build and 15 groups, run locally after the third-pass fixes; the group sizes are in the run log). |
| 18 | Platform packaging checks pass | Automated checks only | CI builds all four installers, starts each packaged app twice and checks the saved token and database survive, and checks checksums and size. No physical install, upgrade or uninstall test. |
| 19 | Documentation matches the product | Met as far as checked | Guides written from the code in this pass; error found and fixed while writing (AI helpers, button names). |
| 20 | Legal and privacy limitations disclosed | Disclosed, **not reviewed by a lawyer** | Pages make no compliance claims. |
| 21 | Known limitations published | Met | `CAPABILITIES.md`, guides, `ULTIMATE_PRODUCT_AUDIT.md`. |
| 22 | No unresolved critical or high issue hidden | Met | No critical or high issue is known to be open. The one high issue found (finding 1 of the audit) is fixed. Unknown issues on real websites, real providers and real installs are possible because those were never tested. |

## Blockers for calling it 1.0.0

1. Real mail provider test (owner's mailbox).
2. Real AI provider test.
3. Real website test with a throwaway login.
4. Real MCP client test.
5. Installed-app test on Windows, both Mac chips and Linux, including upgrade and uninstall.
6. Branded Chrome and Edge exercised.
7. Code signing and notarization (or an explicit decision to ship unsigned with the warning).
8. Lawyer review of terms and privacy pages.

## Remaining manual tasks
See `RELEASE_CHECKLIST.md`.

## Second independent review
A fresh reviewer found no critical or high issues and 11 lower ones; the practical ones are fixed (see `SECURITY_AUDIT.md`). Open items are listed there with reasons.

## CI results
Recorded in the pull request. At the time of writing, the earlier CI run on this branch passed the tests and the macOS and Linux builds; the Windows build failed only in the new restart check, because the script used a command Windows does not have (`shasum`). That was fixed in the next commit. 
**Result for commit d756459 (the 0.9.0 code, with all security fixes):** CI run 50608793491 succeeded: tests (full `test:all` plus `npm audit --omit=dev`), installer builds on Windows, macOS Apple Silicon, macOS Intel and Linux, the start-twice persistence check on each, and the integrity job (checksums verified, bill of materials valid, an installer of believable size for every platform). These were built on GitHub's machines; nobody installed them by hand, and they are unsigned.

**Result for commit 31d67d9 (final security fixes):** CI runs 50658442795 (pull request) and 50658437318 (push) both succeeded on all jobs: tests, builds on four platforms, start-twice persistence check, Electron fuse read-back (RunAsNode, NODE_OPTIONS, inspect flags disabled; only-load-from-asar enabled), and the integrity job. Locally the full `npm run test:all` passed 173 of 173. Installers remain unsigned CI artifacts. The verdict stays B: nothing real (mail provider, AI provider, MCP client, signed installers, hand installation) was verified.

**Third pass (restore limits, error text, network policy):** full `npm run test:all` passed locally, 260 of 260, 0 failed, including the new `safe-text`, `netpolicy` (62), `netguard` (4) and `netfence` (real Chromium, 2) tests. The first run failed 3 download tests because those fixtures had not allowed their own local test site; the fixtures were fixed, the policy was not loosened. CI for the commit that carries this pass is recorded in the pull request. Not verified: behaviour behind a company web proxy, and any real website.

**CI for the third pass:** commit 981977d, pull request run 50828392041 succeeded on every job (tests, Windows, macOS Apple Silicon, macOS Intel, Linux builds with start-twice check and Electron fuse read-back, integrity). Three earlier CI attempts for this pass failed and were fixed in the code, not by relaxing tests: a name listing IPv6 first (localhost), an unhandled reset on a closed tunnel socket, and the test fixtures described above.

**Fourth pass (final preparation):** README download links fixed (absolute URLs) and a docs link test added; the network filter now chains to `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` and an independent re-read fixed two weaknesses (see `SECURITY_AUDIT.md`). Full `npm run test:all` passed locally: 260 of 260, 0 failed, 15 test runs after type check, lint (0 errors, 1 old warning) and build. The PR diff against `main` (68 files) was read for unrelated changes: only intended ones (rename links, CSP moved to per-request, redirect lock, folder mode, new files). `EXTERNAL_VERIFICATION.md` was rewritten against the real screen labels; one claim (checksums inside CI downloads) was wrong and removed.

**CI for the fourth pass:** commit 703302a, pull request run 51013776800 succeeded. The push-event run for the same commit (51013764611) was cancelled by GitHub: its macOS Apple Silicon job was cancelled and the integrity job therefore skipped, so it is not counted as evidence; the pull request run covers the same commit. Jobs in the pull request run: test, build on Linux, macOS Intel, macOS Apple Silicon and Windows (each with the start-twice persistence check and Electron fuse read-back), and integrity (checksums, SBOM, installer sizes). Built on GitHub's machines; unsigned; not installed by hand.
