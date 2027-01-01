# Dohoro product audit for 1.0.0

Audited on branch `release/dohoro-v1`, starting from `main` at v0.8.6 (commit b543896). Every row says what was checked. "Verified" means an automated test ran and passed in this repository. Nothing here was checked against a real mail provider, AI provider, public website, MCP client or installed desktop app, and those gaps are listed at the end instead of being hidden.

## About the version mismatch

`package.json` says 0.8.6, but `docs/MASTER_REQUIREMENTS_AUDIT.md` opens with "Audited at v0.7.0 (commit 379a012)". That is not a bug in the code. The master audit was written at 0.7.0 and each later release changed individual rows and added sections (E2 to E4, F, G) without rewriting the header. Rows changed after 0.7.0 name their version in their evidence. The release notes (`docs/RELEASE_NOTES.md`) are the complete history. Use this document and `V1_RELEASE_VERIFICATION.md` as the current statement.

## Findings from this pass

| # | Severity | Finding | Evidence | Status |
|---|---|---|---|---|
| 1 | High | A CSV with more than about 3000 rows could not be stored. The row limit setting allows up to 5000, but one insert statement for 5000 rows exceeds SQLite's limit on bound values, so the run failed with a server error. | Reproduced with `createBatchItems` at 500 rows (ok), 2500 (ok), 5000 (failed with "Failed query: insert into batch_items"). `src/lib/store.ts` | Fixed: rows go in as chunks of 250 inside one transaction (all or nothing). Test added in `tests/backup.test.ts` (5000 rows stored, in order; a bad batch stores nothing). |
| 2 | Medium | Repository was renamed to `dohoro` but links, legal pages, site metadata, sitemap and the 404 page still pointed at the old name. | grep for the old name in README, LICENSE, `docs/`, `src/` | Fixed. Public site address is now `https://dikshant-exe.github.io/dohoro/` once Pages is on. |
| 3 | Low | The public site had a sitemap but no `robots.txt`. | `docs/` listing | Fixed (`docs/robots.txt`, points at the sitemap). |
| 4 | Low | The MCP `initialize` reply still named the server `doneonce`. | `src/app/api/mcp/route.ts` | Fixed, test updated. |
| 5 | Low | Missing documentation: no workflow/CSV guide, email/AI guide, MCP guide or development/testing guide. | `docs/` listing | Added (`GUIDE_*.md`, `DEVELOPMENT.md`). |
| 6 | Low | `docs/CHECKLIST.md` was out of date. | Read in full | Fixed in 0.8.6. |
| 7 | Correction | An earlier status message said the legal pages had no contact method. That was wrong: they point to the repository's Issues page (`CONTACT_URL` in `src/lib/legal.ts`). | `src/lib/legal.ts`, `docs/terms.html` | Corrected. A dedicated email address would still be better for security reports; that is the owner's choice. |

| 8 | Medium | Header-only and binary CSV files were accepted and created empty runs. | `tests/errors.test.ts` ("broken CSV files") failed before the fix | Fixed in the web and MCP routes. |
| 9 | Medium | Restored backups skipped the import checks. | Second security review | Fixed. See `SECURITY_AUDIT.md`. |
| 10 | Low | CI never ran on branches, so installers and the packaged app were only checked after merging to `main`. | `.github/workflows` | Added `ci.yml` (never publishes). |

## Subsystem review

| Area | What exists | Verified by | Gaps |
|---|---|---|---|
| Recording | In-app recorder and optional Chrome extension; passwords, cookies and authorization headers never recorded; sensitive fields masked | `unit`, `extension`, `e2e` tests | Only the sample portal and local test sites |
| Compilation | Recording to readable steps, unsupported actions listed, validation with plain errors | `unit`, `e2e` | Real sites untested |
| Execution | Waits, late content, frames (same site), dialogs, popups, drag, tables and lists, downloads with caps, human-check stop, leave-allowed-site stop, cancel, pause for repair, interruption recovery | `engine`, `e2e`, `downloads` | Real network failures and expired logins on real sites; cross-origin frames unsupported by design |
| Browser support | Uses Chrome, then Edge, then bundled Chromium | CI and tests use bundled Chromium | Branded Chrome and Edge were **not** exercised in tests |
| Workflows and CSV | Create, edit, copy, rename, delete, import, export, versions, history; CSV templates, mapping, preflight, duplicates, row limit, per-row status and rerun | `unit`, `e2e`, `errors`, `hostile` | UI with 5000 rows not measured |
| Approval | Server-enforced, bound to exact content and recipient, invalidated by edits, refused after cancel, not skippable via API or MCP | `safety`, `email`, `mcp`, `strict` | None known |
| Email | SMTP, preview, approval, daily limit, do-not-email list, uncertain outcomes never resent | `email`, `safety` against a local test mail server | Never sent through a real provider; no OAuth providers |
| AI | Optional, OpenAI-compatible, schema-checked, never executes anything, sends names only | `email`/`unit` with a stand-in server | Never tried against a real provider or local model |
| MCP | Six tools, per-agent keys, scopes, per-agent run isolation, audit log, rate limit | `mcp`, `strict` | No real MCP client |
| Data | Migrations 0000 to 0003, backup and restore with approvals stripped, older-version restore, profile vault | `backup`, `strict` | Restore of very large files untested |
| Desktop | Electron with context isolation, sandbox, no Node in pages, no preload or IPC, permission lockdown, navigation lock, single instance | Config read in `electron/main.cjs`; packaged launch smoke test in CI on four platforms | Not installed and used by hand; no uninstall or upgrade test |
| UI | Accessible (axe scan of 14 pages, skip link, keyboard test), phone width, friendly 404 and error pages | `a11y`, `ui`, `errors`, manual probe of error routes | No user testing |
| Site and SEO | Title, description, Open Graph, canonical, JSON-LD, sitemap, robots, favicon, legal pages | `site` test | Pages not enabled yet; check after enabling |
| Release | Checksums, SBOM, four platform builds | CI runs | Installers unsigned, not notarized; no auto-update |

## What could not be done, and why

- No real-account tests (mail, AI, websites, MCP client): they need the owner's accounts.
- No signing or notarization: no certificates.
- No manual testing of installed apps on Windows or Mac: no such hardware here.
- GitHub Pages, repository description and topics: the GitHub API refuses these from this environment.
- Legal review: needs a lawyer.
