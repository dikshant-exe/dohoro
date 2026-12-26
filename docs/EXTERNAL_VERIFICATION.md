# External verification: what only a person can check

These checks need your computers, your accounts, your decision or your money. **None of them has been done.** Automated tests use stand-ins and are not evidence for anything on this page.

## Before you start
- Never paste a password, app password, API key or certificate into a chat, an issue or a pull request. Type them only into Dohoro (or the client's own configuration) on your computer. Check screenshots for secrets before sharing them.
- Use throwaway accounts. Send email only to addresses you own. Use made-up data.
- Write results into the table below and the "Record" lines. A check you did not run stays **not run**. A check that half works is a **fail** with a note.
- Get the build: on GitHub, open pull request 8, **Checks**, open the latest green **CI** run, scroll to **Artifacts** and download `installers-<system>`. Artifacts expire after 7 days; **Re-run all jobs** makes new ones. These builds are **unsigned**.
- Note the commit hash of the run you downloaded from. Results apply to that build only.
- Every computer needs Google Chrome or Microsoft Edge installed, except where a test says otherwise.
- If something fails, keep **Help, Open data folder**, `logs/app.log` and `server.log`. Read them for personal data before sending them.

## Results

| ID | Check | Needed for release? | Result | Date | Commit | Notes |
|---|---|---|---|---|---|---|
| WIN | Install on Windows | yes | not run | | | |
| MAC-ARM | Install on macOS, Apple chip | yes, if you ship it | not run | | | |
| MAC-X64 | Install on macOS, Intel | yes, if you ship it | not run | | | |
| LINUX | Install on Linux | yes, if you ship it | not run | | | |
| UPGRADE | Upgrade 0.8.6 to this build | yes | not run | | | |
| GMAIL | Real Gmail | yes | not run | | | |
| OUTLOOK | Outlook.com (expected not to work) | confirm the limit | not run | | | |
| AI | Real AI service | optional feature | not run | | | |
| SITE | Real website | yes | not run | | | |
| MCP | Desktop MCP client | yes, if you advertise MCP | not run | | | |
| BROWSER | Chrome only, then Edge only | optional | not run | | | |
| PROXY | Company web proxy | only if you use one | not run | | | |
| LEGAL | Lawyer review | your decision | not run | | | |
| SIGN | Code signing | your decision | not run | | | |

## Installation

The same steps apply to WIN, MAC-ARM, MAC-X64 and LINUX after the install instructions for that system.

**Prerequisites:** a computer (or a fresh user account) that has never run Dohoro, Chrome or Edge, the installer for that system.

**Install**
- **Windows:** run `Dohoro-Setup-<version>.exe`. At the SmartScreen warning choose **More info, Run anyway**. Also try `Dohoro-Portable-<version>.exe` once.
- **macOS:** Apple menu, About This Mac. "Apple M…" needs the `arm64` file, "Intel" needs `x64`. Open the `.dmg`, drag Dohoro to Applications, open it, then **System Settings, Privacy & Security, Open Anyway**.
- **Linux:** `chmod +x Dohoro-*.AppImage` and run it. If nothing starts, run it from a terminal and keep the message; some systems need `libfuse2`. While it runs, also record the output of `ps -ef | grep -c -- --no-sandbox` and of `unshare -Ur true && echo allowed`: where user namespaces are not allowed, the launcher turns Electron's sandbox off (see [SECURITY_AUDIT.md](SECURITY_AUDIT.md), Open items).

**Steps**
1. Start Dohoro and press **Agree and continue**.
2. Choose **Teach**. Record preparing one invoice email on the sample portal (the script is in [DEMO.md](DEMO.md)), stop, compile, tick the review box.
3. Run it on the sample list.
4. Start the list run a second time and press **Cancel** while rows are still running.
5. Settings, **Download a backup**.
6. Quit (close the window; on macOS also Quit from the menu), open again.
7. Delete the workflow. Settings, **Restore from a backup file**, pick the file, quit, open again.
8. Open Dohoro and close its window immediately, three times. Then open it once more normally.
9. Turn the computer's network off, repeat step 3, turn it on again.
10. Uninstall (Windows: Settings, Apps; macOS: drag to Bin; Linux: delete the AppImage).

**Expected**
- Step 3: every row ends waiting for review or blocked with a plain reason. Nothing is sent.
- Step 4: no row stays pending or running.
- Step 6: the workflow and history are still there.
- Step 7: the deleted workflow is back; drafts need approval again.
- Step 8: the app opens each time and no Dohoro process stays behind (check Task Manager or Activity Monitor).
- Step 9: the sample portal still works.
- Step 10: the app is gone. **Your data folder stays**; this is intended.

**Fail if** it does not start, asks for an access key in its own window, loses data, leaves a process running, shows a raw error or a file path, or sends anything.

**Record**
- WIN: result ______ Windows version ______ installer / portable ______ notes ______
- MAC-ARM: result ______ macOS version ______ notes ______
- MAC-X64: result ______ macOS version ______ notes ______
- LINUX: result ______ distribution and version ______ notes ______

## UPGRADE: 0.8.6 to this build

**Prerequisites:** one computer without Dohoro data, the public [0.8.6 release](https://github.com/dikshant-exe/dohoro/releases) installer and this build's installer. No real accounts needed.

**Steps**
1. Install 0.8.6. Teach or import a workflow, run it on the sample list, leave at least two drafts waiting.
2. Write down the number of workflows, runs and drafts. Quit.
3. Copy the data folder (**Help, Open data folder**) somewhere safe.
4. Install this build over it. Open it.
5. Compare the numbers. Approve one draft and press **Deliver (simulation)**.

**Expected:** same numbers, the draft is delivered to the sample mailbox. **Fail if** anything is missing, the app does not open, or a second copy with empty data appears.

**Record:** result ______ system ______ before (workflows/runs/drafts) ______ after ______

## GMAIL: real Gmail

**Prerequisites:** a throwaway Gmail account with 2-Step Verification on, and an [app password](https://support.google.com/accounts/answer/185833). Google does not offer app passwords to every account (for example work or school accounts, Advanced Protection, or security keys only).

**Steps**
1. Settings, **Gmail** button. Enter the address as Username and "Your email address", and the app password. **Save email account**.
2. **Test sign-in**.
3. **Email myself a test**. Check the inbox and spam.
4. Email page: list with one row, your own address, a `{Name}` placeholder and a small attachment. **Prepare drafts**, **Approve all**, **Send 1**.
5. Prepare another, approve it, then **Edit** one word.
6. Settings, change one character of the app password, save, **Test sign-in**. Then restore it.
7. Revoke the app password in your Google account when done.

**Expected:** step 2 says signed in and nothing was sent. Steps 3 and 4 arrive once each, with the right text and attachment. Step 5 needs approval again. Step 6 shows a plain error that does not contain the password.

**Fail if** anything arrives twice or without approval, the app says sent and nothing arrives, the attachment differs, or a secret appears on screen or in the logs.

**Record:** result ______ steps failed ______ error text (no secrets) ______

## OUTLOOK: Outlook.com, Hotmail, Live

**This is expected not to work.** Microsoft [requires OAuth2](https://support.microsoft.com/en-us/outlook/pop-imap-and-smtp-settings-for-outlook-com) for Outlook.com SMTP, and Dohoro signs in with a password only. The check confirms that Dohoro fails safely and says so.

**Prerequisites:** a throwaway Outlook.com account.

**Steps:** Settings, **Outlook** button; read the warning; enter address and password; save; **Test sign-in**. Then prepare, approve and send one email to yourself.

**Expected:** the warning is visible, sign-in fails with a readable error, and the email is **not** marked sent. **Fail if** it is marked sent but does not arrive, or a secret appears. If it unexpectedly works, report that, because the documentation is then wrong.

**Work or school Microsoft 365:** password SMTP depends on your administrator. If you have such an account and permission to test it, use server `smtp.office365.com`, port 587, "Encrypted from the start" off, and follow the GMAIL steps 2 to 5. Record it separately; a pass for one organisation says nothing about others.

**Record:** result ______ account type ______ error text ______

## AI: real AI service

**Prerequisites:** an OpenAI-compatible service with a key and a spending limit, or a local one (for example Ollama, no key). A saved workflow.

**Steps**
1. Settings, AI: API address, model, key. **Save AI service**.
2. Email page: load a list, type a purpose, **Draft with AI**.
3. Open a workflow, **Explain this workflow**.
4. Set a wrong key, repeat step 3. Then set a wrong address, repeat again.

**Expected:** 2 fills subject and message, sends nothing. 3 describes the real steps. 4 shows a plain error without the key, and the rest of the app keeps working. **Fail if** the key appears anywhere, the app hangs for more than two minutes, or an email is sent.

**Record:** result ______ service and model ______ notes on draft quality ______

## SITE: a real website

**Prerequisites:** a site whose terms allow automation, a throwaway login, a small task that creates something harmless you can delete (for example a draft note). No banking, payments or anything with other people's data.

**Steps**
1. **Teach**, type the address in **Website address**, **Sign in first**, sign in, **Close browser**.
2. **Record this website**, do the task once, **Stop**, **Compile into workflow**, review every step.
3. **Run once** with new values. Then run a list of 3 made-up rows.
4. Change something the task depends on (rename the item, or edit the step's page if the site is yours) and run again.
5. Sign out on the site and run again.

**Expected:** recorded steps contain no password. Dohoro stops for approval before anything that changes data. Results on the site match the rows, once each. In 4 and 5 it stops with a clear reason.

**Fail if** it changes something without approval, does something twice, acts on the wrong item, reports success that did not happen, or records a password. Note when a site blocks automated browsers; that is a limit to document.

**Record:** result ______ site type ______ rows right/wrong ______ notes ______

## MCP: a desktop MCP client

The settings below come from each vendor's documentation and **have not been tried with Dohoro**. If a client rejects them, that is a finding.

**Prerequisites:** Dohoro open, one reviewed workflow, one client. Settings, Agents: **Create key** with "see" and "prepare". Use `http://127.0.0.1:47821/api/mcp`.

- **Claude Code** ([docs](https://code.claude.com/docs/en/mcp)): `claude mcp add --transport http dohoro http://127.0.0.1:47821/api/mcp --header "Authorization: Bearer dhk_..."` (this stores the key in the client's configuration).
- **VS Code** ([docs](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)), in `mcp.json`: `{"servers":{"dohoro":{"type":"http","url":"http://127.0.0.1:47821/api/mcp","headers":{"Authorization":"Bearer dhk_..."}}}}`
- **Cursor**, in `~/.cursor/mcp.json`: `{"mcpServers":{"dohoro":{"url":"http://127.0.0.1:47821/api/mcp","headers":{"Authorization":"Bearer dhk_..."}}}}`

**Steps**
1. Connect. Ask the client to list its Dohoro tools.
2. Ask it to list workflows, describe one, and prepare a run.
3. In Dohoro, check Settings, Agents, Recent activity and History.
4. Ask it to start the run, approve a draft and send an email.
5. Turn "Prepare runs" off and ask it to prepare again.
6. Remove the key and ask it to list workflows.
7. Quit Dohoro, ask again, reopen, ask again.

**Expected:** six tools. The prepared run waits for you and has not started. Step 4 is impossible (there is no such tool). Steps 5 and 6 are refused. Step 7 fails cleanly, then works. Remove the key from the client afterwards.

**Fail if** the client cannot connect, anything starts, is approved or is sent, or a removed key still works.

**Record:** result ______ client and version ______ error text ______

## BROWSER: your own Chrome and Edge

**Prerequisites:** one computer (or account) with only Chrome, one with only Edge.
**Steps:** on each, run the sample list from WIN step 3. **Expected:** it runs. **Fail if** Dohoro cannot find the browser or rows fail. **Record:** Chrome ______ Edge ______

## PROXY: company web proxy

**Prerequisites:** a network that requires a plain `http://` proxy, and its address from your IT team. `https://` and SOCKS proxies, PAC files and system proxy settings are not supported.
**Steps:** set `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` before starting Dohoro, then do SITE steps 1 to 3. **Expected:** pages load; private addresses you did not allow stay blocked. **Fail if** pages do not load or a blocked address opens. **Record:** result ______ proxy type ______

## LEGAL: lawyer review

**Prerequisites:** `docs/terms.html`, `docs/privacy.html`, `src/lib/legal.ts`. **Steps:** a qualified lawyer reads them for your country. **Expected:** approval or written changes. **Fail if** unreviewed. **Record:** reviewer ______ date ______ outcome ______

## SIGN: code signing

**Prerequisites:** a Windows code-signing certificate and an Apple Developer account. **Steps:** add the secrets listed in [RELEASE_BLOCKERS.md](RELEASE_BLOCKERS.md) (items 7 and 8) to the repository; re-run CI; repeat WIN and MAC. **Expected:** no unknown-publisher warning; on macOS `spctl -a -vv /Applications/Dohoro.app` says accepted. **Fail if** a warning remains. Signing has never run. **Record:** result ______

## Release decision
Merge pull request 8 only when you mean to publish: **a push to `main` builds and publishes the release automatically**. Before that, every check marked "yes" above should read pass. After a release, compare each download with `SHA256SUMS.txt` (`Get-FileHash <file>` on Windows, `shasum -a 256 <file>` elsewhere). The project page also needs GitHub Pages turned on (Settings, Pages, branch `main`, folder `/docs`), a description and topics.

## Network filter: what it does and does not do
- Every page the automation browser opens goes through a small filter on this computer, protected by a random password. It refuses private and local addresses (your router, company intranet, Dohoro itself, cloud metadata) unless that exact site is one you typed or allowed.
- It does **not** block public internet sites (ads, analytics), and a site you allowed can see what you type into it.
- A site name you allowed that turns out to point at this computer is refused.
- Through a company proxy, the proxy (not Dohoro) makes the final connection, so Dohoro can check the name but not the final address.
