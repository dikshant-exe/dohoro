# Dohoro: project status and handoff

**State: frozen release candidate (version 0.9.0). Not released. Not verified for production use.**

| | |
|---|---|
| Repository | https://github.com/dikshant-exe/dohoro |
| Branch | `release/dohoro-v1` |
| Pull request | #8, **open, draft**, base `main` |
| `main` | unchanged at v0.8.6 (commit `b543896`) |
| Head commit when this file was written | `146f157`; this file is added on top by the next commit (`git log -1` shows the real latest) |
| Published release for this work | none. Nothing from this branch has been published or distributed |

## What Dohoro does
"Do a browser task once while Dohoro watches. Then repeat it for a whole list. It runs on your own computer." You teach a task in a browser, Dohoro turns it into a workflow, and you run it on a CSV list. Anything that changes data or sends email waits for your approval, and an approval is tied to the exact content you reviewed. A built-in sample portal and sample mailbox let it be tried with no accounts.

## Architecture and technologies
- **App:** Next.js 16 (app router) with a gate in `src/proxy.ts` (loopback Host only, same-origin writes, bearer token in desktop mode, rate limits, per-request script nonce).
- **Data:** SQLite through libSQL and Drizzle (migrations 0000 to 0003). Secrets (mail password, AI key) sealed with AES-256-GCM; the key comes from the operating system's secure store in the desktop app.
- **Automation:** Playwright 1.63 drives Chrome, Edge or bundled Chromium. Every automation browser connects through a local filtering proxy (`src/lib/netguard.ts`, `src/lib/netpolicy.ts`).
- **Desktop:** Electron 45 packaged with electron-builder for Windows, macOS (Apple Silicon and Intel) and Linux. The server runs in a utility process. Electron fuses are set.
- **Agents:** an MCP endpoint (`POST /api/mcp`) with per-agent keys, scopes, run isolation and an audit log.
- **Tests and CI:** `npm run test:all` (type check, lint, build, 15 test runs). `.github/workflows/ci.yml` runs on pull requests and branch pushes and **cannot publish**. `release.yml` publishes only on a push to `main`.
- Where to look: `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT.md`.

## Completed functionality
Teach by recording; compile to a reviewable workflow; run on CSV (up to 5000 rows) with preflight checks; per-row approvals; email drafting, review, sending and a do-not-email list with limits; optional AI help (schema-checked replies); workflow export and import; backup and restore; website sign-in profile (encrypted while the browser is closed); MCP agent access; scheduling while the app is open; legal pages; installers and a bill of materials produced by CI. Not built on purpose: Gmail, Outlook, Sheets, Slack and Notion integrations, schedules that run while the app is closed, notifications, automatic updates (`docs/RELEASE_BLOCKERS.md`).

## Security improvements in this release candidate
Three independent reviews were attempted; two returned reports and the third did not complete. Fixed and covered by tests: secrets no longer wiped by unrelated saves; restored backups validated like imports with approvals removed; imported workflows ask before acting; agents cannot read teaching examples; sent emails cannot be removed and resent; rate limits on every send path; a damaged settings file blocks email until you confirm; an attachment's hash is locked at approval; nonce-based page scripts; Electron fuses; redirect locking; restore archive limits (bomb, ratio, entry count, odd names); no local file paths in errors; private and local addresses blocked for pages in the automation browser; company proxies via `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`; only `main` can publish a release. Full table: `docs/SECURITY_AUDIT.md`. This is not a penetration test or a third-party audit.

## Latest test and CI evidence
- **Local, `npm run test:all`:** 260 of 260 passed, 0 failed (15 test runs), run on commit `703302a`'s code. Lint: 0 errors, 1 old warning. `npm audit --omit=dev`: 0 vulnerabilities (checked in CI).
- **CI, pull request run 51016489632 on `146f157`:** tests, Linux, Windows, macOS Intel, macOS Apple Silicon and integrity (checksums, SBOM, installer sizes) all succeeded. The Apple Silicon job was cancelled twice while waiting for a GitHub runner and passed on re-run with no code change.
- **Push-event runs** have been cancelled several times by the same runner shortage. They are not counted as evidence.
- Installers from CI are **unsigned**, were built on GitHub machines, and nobody has installed one by hand.
- Exact records: `docs/V1_RELEASE_VERIFICATION.md`.

## Known limitations
See `docs/SECURITY_AUDIT.md` ("Still open, with reasons") and `docs/ULTIMATE_PRODUCT_AUDIT.md`. In short: system proxy settings and PAC files are not read; a site you allow is trusted (including what you type into it); pages can still reach public internet sites; the database and backups are not encrypted; sign-in data sits in a normal folder while the browser is open; the installers are unsigned.

## Remaining external verification (needs a human)
Never done, and not claimed anywhere: real mail provider, real AI provider, real website, real MCP client, installed apps on real machines, branded Chrome and Edge, Windows and Apple signing, lawyer review of the legal pages, GitHub Pages and repository description, a company proxy if you use one. The mail, AI and MCP tests used local stand-ins only. Step-by-step: `docs/EXTERNAL_VERIFICATION.md`; list and secrets needed: `docs/RELEASE_BLOCKERS.md`.

## How to resume release preparation
1. Check the state: `git fetch`, then confirm branch `release/dohoro-v1` is at the commit above, PR #8 is open and draft, and the latest pull request CI run is green (Actions tab).
2. Do the checks in `docs/EXTERNAL_VERIFICATION.md` (A to H) and write down results. Never paste secrets anywhere but Dohoro's own Settings page.
3. Optional: add the signing secrets listed in `docs/RELEASE_BLOCKERS.md` (items 7 and 8). CI then signs by itself.
4. Fix anything the checks find on this branch, run `npm run test:all`, push, and wait for green CI on all four platforms.
5. Update `docs/V1_RELEASE_VERIFICATION.md`, `docs/RELEASE_CHECKLIST.md` and `docs/RELEASE_NOTES.md` with the real results, and bump the version to 1.0.0 in `package.json`, `package-lock.json` (lines 3 and 9) and `src/app/api/mcp/route.ts`.
6. Merge PR #8 **only when you mean to release**: a push to `main` builds and publishes the release automatically. Afterwards close Dependabot PRs #1 to #4 (their changes are already in this branch).
7. Not yet decided: whether the first public version should be 1.0.0 or stay 0.9.x until the external checks pass. My reading of the evidence is that 1.0.0 is premature until at least the installed-app, real-mail and real-website checks pass.
