# Launch checklist (things only the owner can do)

Everything the code can do is done and tested (see `MASTER_REQUIREMENTS_AUDIT.md`). These steps need your accounts, money or a person.

## 1. GitHub settings (2 minutes)
- Settings > Pages > Source: "Deploy from a branch", branch `main`, folder `/docs`. The site files are already in `docs/`.
- Settings > General: rename the repository to `dohoro`, and set the description and topics (for example `automation`, `local-first`, `playwright`, `nextjs`, `electron`).
- Settings > General > Social preview: upload `docs/og.png`.
- Settings > Advanced Security: enable private vulnerability reporting.
- Pull requests: decide on the open Dependabot updates (see `RELEASE_BLOCKERS.md`). Merge them one at a time and watch that the release workflow still passes.

## 2. Tests that need real accounts (use your own, never commit credentials)
- Real mail: Settings > Email, use a throwaway mailbox and send one test message to yourself.
- Real AI: Settings > AI suggestions with your own key, then check a suggestion is shown and nothing runs without approval.
- A real website: record a small task on a site you own or are allowed to automate, with a throwaway login.
- Installed desktop app on Windows and Mac: install from the release, open it, run the sample portal task, quit, reopen, and check the saved sign-ins still work.
- Connect a real MCP client with an agent key and try `prepare_run`.
After each one, tell me what happened and I will update the audit with the honest result.

## 3. People and paper
- Have a lawyer read `docs/terms.html` and `docs/privacy.html` (they make no compliance claims and are not legal advice).
- Add a contact method to `docs/terms.html`, `docs/privacy.html` and `src/lib/legal.ts` (they have none yet; for example the repository's Issues page, or an email address you choose). I did not invent one.

## 4. Money-dependent
- Windows code-signing certificate and Apple Developer ID plus notarization. Until then the installers are unsigned and the operating system will warn. The README says so.
- Optional: a domain name for the site.

## 5. Deliberately not built
- Gmail, Outlook, Sheets, Slack and Notion integrations (they need real accounts and cannot be honestly tested here).
- Schedules that run while the app is closed (needs a background service that cannot be verified here).
- Failure notifications.
