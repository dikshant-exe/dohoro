# Release checklist

Used for every release, and required before calling any version 1.0.0. Items marked **owner** need your accounts, hardware or approval.

## Before merging to `main`
- [ ] Work is on a branch (`release/dohoro-v1`), reviewed as a pull request. Pushing to `main` builds and **publishes** a release automatically, so merge only when ready.
- [ ] `npm run test:all` passes (type check, lint, unit, security, backup, MCP, import/export, email, errors, hostile, downloads, browser engine, accessibility, UI, schedule, end to end). Record the exact result in `V1_RELEASE_VERIFICATION.md`.
- [ ] `npm audit --omit=dev` shows no vulnerabilities.
- [ ] `version` raised in `package.json`, `package-lock.json` (lines 3 and 9) and the MCP version in `src/app/api/mcp/route.ts`.
- [ ] `docs/RELEASE_NOTES.md` has a section for the new version.
- [ ] `docs/MASTER_REQUIREMENTS_AUDIT.md`, `ULTIMATE_PRODUCT_AUDIT.md`, `SECURITY_AUDIT.md`, `CAPABILITIES.md` and the guides still match the code.
- [ ] Legal pages rebuilt (`npx tsx scripts/build-legal.ts`) if legal text or dependencies changed.

## Real-world checks (owner; never fake these)
- [ ] Real mail provider: Settings, Email, "Test sign-in", then "Email myself a test", with your own mailbox.
- [ ] Real AI provider (or local model): draft one email wording and one workflow explanation. Confirm nothing runs on its own.
- [ ] One real website you are allowed to automate, with a throwaway login: record, review, run once, run a short CSV, rerun a failed row.
- [ ] A real MCP client connected with an agent key: list, describe, prepare a run, read status. Confirm it cannot start or approve.
- [ ] Windows: install, first launch, run the sample portal task, quit, reopen, saved sign-in still works, upgrade over the old version, uninstall.
- [ ] macOS (Apple Silicon and Intel): same as above.
- [ ] Linux AppImage: same as above.
- [ ] Branded Chrome and Edge are each found and used.

## Publishing
- [ ] Windows code-signing certificate and Apple Developer ID with notarization (owner). Without them, say "not code-signed" in the README and release notes.
- [ ] Download each installer from the release, check it against `SHA256SUMS.txt`.
- [ ] GitHub: Pages on (branch `main`, folder `/docs`); repository description and topics; social preview image `docs/og.png`; check the site, sitemap, robots and 404 page after Pages is on.
- [ ] Lawyer has read the terms and privacy pages (owner). Until then, the release notes say they have not had legal review.
- [ ] Decide on open dependency-update pull requests.
- [ ] Only then: merge to `main` (this publishes), and confirm the release has 4 platform installers, checksums and the software bill of materials.

## Not claimed until true
Code-signed or notarized installers, automatic updates, compliance certifications of any kind, support for any specific mail provider, AI provider or MCP client that was not actually tested.

## Network policy checks (added in the third pass)
- [x] Automated: `tests/netpolicy.test.ts`, `tests/netguard.test.ts`, `tests/netfence.test.ts` pass.
- [ ] **owner**: teach and run one workflow on a real public site and (if used) one on a company network address; see `EXTERNAL_VERIFICATION.md`.
