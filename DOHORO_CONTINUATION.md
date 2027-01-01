# Dohoro continuation

> **Historical page.** It describes an earlier stage and is not updated. Current state: [ACCEPTANCE.md](docs/ACCEPTANCE.md).

Baseline: `docs/MASTER_REQUIREMENTS_AUDIT.md`. Version 0.8.1.

## Done this phase
- Website sign-ins encrypted at rest while the browser is closed (`src/lib/profile-vault.ts`), tested with a real browser.
- Download size cap and blocked program types (`src/lib/runtime/downloads.ts`), tested with a real browser.
- Restart-recovery test, troubleshooting guide.
- `npm run test:all`: every group 0 failures.

- 0.8.2: fixes from an independent security review (see audit section G).

## Next, in priority order
1. Browser engine: (Drag and drop done 0.8.1.) (Done 0.7.7: stop when a click leaves allowed sites. Done 0.7.6: same-site frames, tables and lists.) (Done in 0.7.2: late content, dialogs, popups, new-tab links, scrolling. See audit section F.)
2. Batch: test the per-row Retry button; multi-select rows. (Done 0.7.3: row limit, daily email limit.)
3. MCP: try with a real MCP client. (Done: permission switches and audit log 0.7.3; per-agent keys 0.8.0.)
4. Real integrations: only SMTP exists. Gmail, Outlook, Sheets, Slack, Notion, webhooks are not built and must be marked unsupported until they are.
5. More UI tests (S2-S3 teaching pause/resume/exclude, S10 run setup form, S13 cockpit). (Done 0.7.6: S1 part, S5, S7, S16, S20, S24.) (Done 0.7.4: axe scan on 14 pages, skip link, sidebar keyboard test.)
6. Scheduling that works when the app is closed, failure notifications. (Done 0.7.5: backup and restore.) Test restoring an older-version backup.
7. Release: signing and notarization (needs certificates), update and rollback story.

## Needs the owner
GitHub Pages, repo rename and description, lawyer review, real mail/AI/site tests with their own accounts.
