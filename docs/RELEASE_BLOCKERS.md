# Release blockers and external dependencies

This lists everything that stops Dohoro from being called 1.0.0, why, and the exact action that clears it. Nothing here is hidden or downgraded. "Engineering" means code I can change; "External" means it needs your account, hardware, money or decision.

## Engineering blockers
**Fixed: Windows could lose the encryption key** if force-closed soon after its first launch (`SECURITY_AUDIT.md`). Shown fixed on CI runners only, not on a real computer. **The public 0.8.6 loses the key this way** (reproduced with its released installer on a Windows runner): its users are exposed until a fixed version is released, which is your decision. `hotfix/` holds a key-loss-only patch for 0.8.6, built and tried in CI. It does not repair computers where the key is already gone and has none of the other fixes.

**Windows: the database library can crash while a process is ending.** The `lifecycle` test ended with an access violation (exit 3221225477) after all its tests passed: once in CI on `a8ca021`, then 3 times in 320 repeats, and once in 106 under a debugger. The debugger shows an invalid read inside `@libsql/win32-x64-msvc` (0.5.29, the newest release) while Node frees its environment. Upstream has an open report, [libsql-js#231](https://github.com/tursodatabase/libsql-js/issues/231), with no fix. The fault inside the library is not identified. Not seen in the installed app, and not tested there. The choices are to accept it or to change database library, which is a large change.

**One unexplained test failure.** On `dab3fc8` one `repair` test failed with `fetch failed` in the push run with Edge and passed in the pull request run. It did not recur in 40 runs, so the cause is unknown. The test output now records the underlying error and the server log.

No other critical or high ones are known. Open lower-severity items are listed in `SECURITY_AUDIT.md` ("Still open, with reasons" and "Open items") and `ULTIMATE_PRODUCT_AUDIT.md`.

## External dependencies

| # | What | Why it blocks | Exact action to clear it |
|---|---|---|---|
| 1 | Real mail provider test | Email has only ever been tested against a local test mail server | Settings, Email, enter your provider's SMTP details with an app password (Gmail or Yahoo; Outlook.com cannot work), press "Test sign-in", then "Email myself a test". Report the result. |
| 2 | Real AI provider test | AI has only been tested against a stand-in server | Settings, AI, enter an endpoint, model and key. Use "Draft with AI" and "Explain this workflow". Report the result. Do not paste the key in chat. |
| 3 | Real website test | Only the sample portal and local test sites are tested | Pick a site you may automate, with a throwaway login. Record, review, run once, run a short CSV. |
| 4 | Real MCP client test | Tested with the official MCP SDK client and the `mcp-remote` bridge, not an end-user application | Create an agent key, point your client at `http://127.0.0.1:47821/api/mcp` (see `GUIDE_MCP.md`), list workflows and prepare a run. |
| 5 | Installed-app tests on real machines | CI builds installers on Windows, both Mac types and Linux and starts the packaged app twice (checks that saved data survives), but nobody has used an installed copy, upgraded it or uninstalled it | Install from the release candidate artifacts, run the sample portal task, quit, reopen, upgrade over an older version, uninstall. |
| 6 | Branded Chrome and Edge | Tests use the bundled Chromium | Run one workflow with Chrome installed and one with only Edge installed. |
| 7 | Windows code signing | Installers are unsigned, so Windows shows a warning | Choose a signing route first. Since June 2023 new certificates keep their key on a hardware token or cloud signing service and are **not issued as `.pfx` files**, so the `WIN_CSC_LINK` secrets the workflows accept only work with an older file certificate. Microsoft's Artifact Signing accepts individual developers only in the USA and Canada. The practical routes are a certificate authority's cloud signing service (check it offers one you can buy from your country and use from GitHub Actions). The workflow step for it then has to be written and tested; it does not exist yet. |
| 8 | Apple Developer ID and notarization | macOS blocks or warns about unsigned apps | Join the Apple Developer Program (99 USD a year, price can vary by region). Create a **Developer ID Application** certificate (needs a Mac or a certificate request made with OpenSSL), export it as .p12, and add secrets `CSC_LINK` (base64 of the .p12), `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`. Until 2026-12-29 `package.json` switched signing off for every Mac build, so these secrets would have done nothing; that is fixed. Signing and notarization have **never run**, so expect to fix something on the first attempt. |
| 9 | Legal review | Terms and privacy text has not been read by a lawyer | Have a qualified lawyer review `docs/terms.html`, `docs/privacy.html` and `src/lib/legal.ts`. Questions for them: liability wording, the sending-email-to-third-parties responsibilities, privacy law that applies where you operate, and the licence. |
| 10 | GitHub Pages, description, topics, social preview | The GitHub API refuses these from this environment (checked: the repository reports Pages off and no description) | Settings, Pages: deploy from branch `main`, folder `/docs`. Settings, General: add description and topics; upload `docs/og.png` as the social preview. |
| 14 | Private vulnerability reporting | It is switched off, so the button `SECURITY.md` mentions is missing | Repository Settings, Security group, Advanced Security, "Private vulnerability reporting", Enable. |
| 11 | Release approval | You asked that nothing is merged or published without your approval | Review the pull request. Merging to `main` only makes a draft release; you publish it. |
| 13 | Company web proxy | The filter chains to a proxy given in `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` (tested against a stand-in only). System proxy settings and PAC files are not read | Only if you use one: set the variables, run check PROXY in `EXTERNAL_VERIFICATION.md`. |
| 15 | Linux sandbox decision | Where the system forbids user namespaces (some distributions, including recent Ubuntu), the AppImage runs without Electron's sandbox so that it can start at all. Dohoro's window loads only its own pages; the websites you automate open in your own Chrome or Edge, not in Electron | Choose one. (a) Keep it and say so in the download notes (current). (b) Refuse to start and explain how to allow it: safer, some people cannot start. (c) Also ship a `.deb`, which can install an AppArmor profile or sandbox helper on Debian and Ubuntu: a new package to build and test on real systems, and no help on other distributions. A `.deb` is **not required** for 1.0 under (a) or (b). Nothing was changed without your decision. |
| 12 | Dependency update pull requests | Several automated dependency pull requests are open on GitHub | Decide on each one. They are separate from this release branch. |

## Not built, on purpose
Gmail, Outlook, Sheets, Slack and Notion integrations; schedules that run while the app is closed; failure notifications; automatic updates. Each would need accounts, a background service or an update server that cannot be honestly tested here. The app marks them unsupported.

## Dependency update pull requests
Open on 2026-12-28: #1 to #4 (GitHub Actions: upload-artifact 7, setup-node 7, checkout 7, download-artifact 8) and #9 to #11 (React, Playwright 1.66.1, TypeScript 7.1.2). #1 to #4 are already applied on this branch and can be closed after it is merged. #9 to #11 are **not** taken. Tested on 2026-12-28:

- **#9 React: do not merge as it is.** It moves `react` to 19.3.1 and leaves `react-dom` at 19.2.6, and React refuses to start with two different versions. Moving both together passed type check, build and the 166 unit tests (browser tests not run); no benefit that would justify it before 1.0.
- **#10 Playwright 1.66.1: wait.** Type check, build, unit and browser tests passed, but with the browser 1.63 ships, because the new one could not be downloaded here. Run the full CI with its own browser before taking it.
- **#11 TypeScript 7.1.2: do not merge.** Type check and build fail (`baseUrl` was removed) and lint crashes.

The step-by-step procedure for items 1 to 9, and backup and deletion checks, is in `EXTERNAL_VERIFICATION.md`.
