# External verification: what only a person can check

These checks need your computers, your accounts, your decision or your money. **None of them has been done.** Automated tests use stand-ins and are not evidence for anything on this page.

## Already checked automatically (you do not need to repeat these)

CI does these on every push, with stand-ins for accounts and on GitHub's machines, not yours:

| Checked | Where |
|---|---|
| Installers build; the packaged app starts, runs the sample list, backs up, restores and restarts | Windows, both Mac types, Linux |
| Quitting with the Dohoro browser open leaves only encrypted sign-ins | Windows and both Mac types. On Linux only that the browser closed properly (no key store). Windows also: a force-close just after the first launch keeps the key (see `SECURITY_AUDIT.md`) |
| Quitting 320 times in a row with the browser open, every fourth end forced, keeps the sign-in and encrypts it | Windows (the `Quit loop` workflow) |
| Sign-ins survive files held by another program and a browser slow to close | Windows file locks; a stand-in for the slow browser |
| The Mac app's signature is complete (ad hoc, not Apple-issued) | Both Mac types |
| Opening Dohoro again while it is still closing starts it | Windows, both Mac types, Linux |
| The Dohoro browser is not given the key that unlocks passwords, or the access token | Linux |
| Sample portal in real Chrome and Edge | See the `browsers` jobs |
| MCP through the official MCP SDK client | Linux |
| Draft-only release script | Linux, against a stand-in for GitHub |

**Still yours:** anything with a real account, a real website, your own computer, warnings shown by the operating system, money or a legal decision. That is everything in the table below.

## Before you start
- Never paste a password, app password, API key or certificate into a chat, an issue or a pull request. Type them only into Dohoro (or the client's own configuration) on your computer. Check screenshots for secrets before sharing them.
- Use throwaway accounts. Send email only to addresses you own. Use made-up data.
- **Evidence for every test**, besides what each test lists: date, commit hash, operating system and version, processor type, the installer's file name and its SHA-256 (`Get-FileHash <file>` on Windows, `shasum -a 256 <file>` on macOS, `sha256sum <file>` on Linux), and a screenshot of each failure.
- Where things are kept (**Help, Open data folder** opens it): Windows `%APPDATA%\dohoro`, macOS `~/Library/Application Support/dohoro`, Linux `~/.config/dohoro`. A computer that once ran the app under its old name, DoneOnce, may keep using that folder. Your data is in the `data` folder inside it; `server.log` sits beside it and `app.log` in `data/logs`.
- Write results into the table below and the "Record" lines. A check you did not run stays **not run**. A check that half works is a **fail** with a note.
- Get the build: on GitHub, open pull request 8, **Checks**, open the latest green **CI** run, scroll to **Artifacts** and download `installers-<system>`. Artifacts expire after 7 days; **Re-run all jobs** makes new ones. These builds are **unsigned**.
- Note the commit hash of the run you downloaded from. Results apply to that build only.
- Every computer needs Google Chrome or Microsoft Edge installed, except where a test says otherwise.
- If something fails, keep **Help, Open data folder**, `logs/app.log` and `server.log`. Read them for personal data before sending them.

## Results

| ID | Check | Needed for release? | Result | Date | Commit | Notes |
|---|---|---|---|---|---|---|
| WIN | Install on Windows | yes | not run | | | |
| DATA | Backup, restore and data deletion | yes | not run | | | |
| MAC-ARM | Install on macOS, Apple chip | yes, if you ship it | not run | | | |
| MAC-X64 | Install on macOS, Intel | yes, if you ship it | not run | | | |
| LINUX | Install on Linux | yes, if you ship it | not run | | | |
| UPGRADE | Upgrade 0.8.6 to this build | yes | not run | | | |
| SIGNIN | Sign-ins encrypted on your computer | yes | not run | | | |
| GMAIL | Real Gmail | yes | not run | | | |
| OUTLOOK | Outlook.com (expected not to work) | confirm the limit | not run | | | |
| AI | Real AI service | optional feature | not run | | | |
| SITE | Real website | yes | not run | | | |
| MCP | Desktop MCP client | yes, if you advertise MCP | not run | | | |
| BROWSER | Chrome only, then Edge only | optional | not run | | | |
| PROXY | Company web proxy | only if you use one | not run | | | |
| LEGAL | Lawyer review | your decision | not run | | | |
| SIGN | Code signing | your decision | not run | | | |

## Start here: the Windows run

One sitting on one Windows 10 or 11 computer covers WIN, SIGNIN and UPGRADE. **It has not been done.** Use a new Windows user account (Settings, Accounts, Other users) so no real data is involved. Commands are for PowerShell, in that account. Stop at the first failure, note the step, and keep `app.log`.

**Setup.** Install Chrome if it is missing (Edge is already there). Download `installers-windows-latest` (see "Get the build"), and from the [0.8.6 release](https://github.com/dikshant-exe/dohoro/releases/tag/v0.8.6) `Dohoro-Setup-0.8.6.exe`. Then:

```
$d = "$env:APPDATA\dohoro"
Test-Path $d                        # must say False
Get-FileHash .\Dohoro-Setup-*.exe   # keep the output; compare 0.8.6 with its SHA256SUMS.txt
```

**A. Upgrade from 0.8.6** (first, while the account is still empty)

1. Run the 0.8.6 installer. It installs for this account only, without questions, and opens Dohoro. Record the sample list task (WIN step 2 below), run it, leave the drafts waiting.
2. Note the number of workflows, runs and drafts. Close the window. `Get-Process Dohoro -ErrorAction SilentlyContinue` must print nothing within 30 seconds.
3. `Copy-Item $d "$env:USERPROFILE\dohoro-086-copy" -Recurse`
4. Run the new installer over it. **Pass:** the same three numbers, and one draft can be approved and delivered to the sample mailbox.

**B. Fresh installation and first launch**

5. Uninstall (Settings, Apps, Dohoro). Then `Remove-Item $d -Recurse -Force` (this account only).
6. Run the new installer. Note what SmartScreen says. **Pass:** the first-run agreement appears, **Agree and continue** works, and the app never asks for an access key.
7. `Get-Process Dohoro | Select-Object -First 1 -ExpandProperty Path` and write down the folder.
8. Do WIN steps 2 to 4 and 9 below.

**C. Saved passwords and sign-ins across a restart**

9. Settings, **Gmail** button. Enter the made-up address `test@example.invalid` and the made-up password `not-a-real-password-123`. **Save email account** (do not test sign-in).
10. `Select-String -Path "$d\data\settings.json" -Pattern "not-a-real-password"` must print nothing, and `Select-String -Path "$d\data\settings.json" -Pattern "enc:v1:" -Quiet` must say True.
11. **Teach**, type the address of a site where you have a throwaway login, **Sign in first**, sign in, **Close browser**. Wait 10 seconds: `Get-ChildItem "$d\data" -Filter "browser-profile*"` shows `browser-profile.enc` and no `browser-profile` folder.
12. Close Dohoro, check no process remains, open it. **Pass:** the email account still shows a saved password, and **Sign in first** on the same site shows you still signed in.

**D. Quit, sign-out and shutdown**

13. With the Dohoro browser still open, close the Dohoro window. Wait 30 seconds, then list processes and `browser-profile*` as above. **Pass:** no process, only the `.enc` file. An automated run has failed this once, so **repeat steps 12 and 13 five times** and keep `app.log` and `server.log` from any failure.
14. Open Dohoro, open its browser again, leave both open, and sign out of Windows from the Start menu. Sign in again. **Before opening Dohoro**, list `browser-profile*` and save `Get-Content "$d\data\logs\app.log" -Tail 30`. Then open Dohoro, wait 10 seconds and list again.
15. Repeat step 14 with **Shut down** instead of sign out.
16. Close Dohoro and click its icon again immediately. **Pass:** it ends up open.

A plain `browser-profile` folder *before* opening in steps 14 and 15 is possible, because Windows may end the app before it finishes. Record it either way. It is a **fail** if the folder is still plain 10 seconds after opening, or you are signed out.

**E. Uninstall and what stays**

17. Uninstall from Settings, Apps. Then:

```
Test-Path "<the folder from step 7>"               # expected False
Test-Path $d                                       # expected True: your data is kept on purpose
Get-ChildItem $d, "$d\data" | Select-Object Name   # names only; keep the list
Get-Process Dohoro -ErrorAction SilentlyContinue   # expected nothing
```

18. Install again. **Pass:** the earlier workflows are there. Then uninstall and delete the Windows test account.

**Send back:** for each letter A to E, pass or fail with the step number; `winver`; the two file hashes; the folder lists; the text of any warning. Never send `settings.json`, `token.txt` or `vault.key`.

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

**Evidence to collect:** the generic list above; a screenshot of the unknown-publisher warning, of the run page after step 3 and of History after step 6; a screenshot of Task Manager or Activity Monitor after step 8; on Linux the output of the two commands.

**macOS, Apple chip and Intel** (run once on each; do not let one stand for the other)

```
uname -m                                                        # arm64 or x86_64
shasum -a 256 ~/Downloads/Dohoro-*.dmg
xattr -p com.apple.quarantine ~/Downloads/Dohoro-*.dmg          # shows it counts as downloaded
codesign --verify --deep --strict --verbose=2 /Applications/Dohoro.app
spctl -a -vv /Applications/Dohoro.app                           # "rejected" is expected without an Apple certificate
pgrep -fl Dohoro                                                # after quitting: nothing
ls ~/Library/Application\ Support/dohoro/data
```

This build is signed ad hoc, not by Apple, so macOS should refuse it at first and then offer **Open Anyway**, and `codesign` should report it valid. If macOS says the app is **damaged** instead, that is a **fail**: record the exact words and the output above, and do not work around it with `xattr -d` for this test. Then do WIN steps 9 to 14 and 16 of the Windows run (use `pgrep`, `ls` and `grep` in place of the PowerShell commands, and **Log Out** and **Shut Down** from the Apple menu).

**Linux**

```
cat /etc/os-release | head -2; uname -m; echo $XDG_CURRENT_DESKTOP
sha256sum Dohoro-*.AppImage && chmod +x Dohoro-*.AppImage && ./Dohoro-*.AppImage
unshare -Ur true && echo "user namespaces allowed"              # in a second terminal
ps -ef | grep -- --no-sandbox | grep -ci dohoro                 # above 0: running without the sandbox
ls ~/.config/dohoro/data
```

Run it once on a desktop with a keyring (GNOME Keyring or KWallet) and, if you can, once without. With one, do steps 9 to 14 and 16 of the Windows run. Without one, Settings must say passwords are not encrypted.

**Platform differences**

| | Windows | macOS | Linux |
|---|---|---|---|
| File | `Setup` (installs) or `Portable` (no install) | `mac-arm64.dmg` (Apple chip) or `mac-x64.dmg` (Intel) | `.AppImage` |
| First-run warning | SmartScreen | "Cannot be opened", then **Open Anyway** | none; needs `chmod +x` |
| Passwords encrypted with | Windows account (DPAPI) | Keychain; it may ask permission | Secret Service (GNOME Keyring or KWallet). Without one, Settings says they are not encrypted |
| Process check | Task Manager, Details | Activity Monitor | `ps -ef \| grep -i dohoro` |
| Extra check | run both installers | record which chip; test Intel and Apple chip separately | sandbox commands above; which desktop (GNOME, KDE) |

**Record**
- WIN: result ______ Windows version ______ installer / portable ______ notes ______
- MAC-ARM: result ______ macOS version ______ notes ______
- MAC-X64: result ______ macOS version ______ notes ______
- LINUX: result ______ distribution and version ______ notes ______

## DATA: backup, restore and data deletion

**Prerequisites:** an installed build on a computer or account with no Dohoro data, a browser, and made-up data only. No real accounts.

**Steps**
1. Run the sample list from WIN step 2 and 3. On the Email page add an attachment to one draft.
2. Settings, **Download a backup**. Write down the number of workflows, runs and drafts.
3. Delete one run in History and delete the workflow. In the data folder, look inside `data/runs` and record what is left.
4. Settings, **Restore from a backup file**, pick the file. Quit completely. Open again. Compare the numbers and check `data` for a `before-restore-…` folder.
5. Restore the same file again, and this time end the app from Task Manager, Activity Monitor or `kill` within a second of opening it. Open it once more.
6. Make a copy of any text file, rename it to `.zip` and try to restore it.
7. Download a backup, then Settings, **Erase my data**, type `ERASE`. Quit and open again. List everything under the data folder.
8. Damage test, **only now that the folder is empty of anything you need**: quit, replace the database file in `data` (the `.db` file) with a text file of the same name, open the app. Then follow what it tells you.

**Expected:** step 3 removes that run's downloaded files. Step 4 brings everything back, with drafts needing approval again and reviewed workflows needing review again. Step 5 ends with complete data, never half. Step 6 is refused and changes nothing. After step 7 no workflow, run, draft, attachment, backup copy or `before-restore-…` folder remains; the empty database and the sign-in key stay, as do `server.log`, `token.txt` and `vault.key` beside `data` (check `server.log` for personal data). Step 8 shows a message naming the database file, and the file is not changed.

**Fail if** anything is lost or half restored, a draft is sendable without a new approval, a bad file replaces your data, erased data can still be found, or the damaged database is silently replaced.

**Evidence to collect:** the counts before and after, a folder listing (names only) before step 7 and after it, screenshots of the messages in steps 6 and 8.

**Platform differences:** on Windows a file that is still in use cannot be deleted; if Erase says so, quit, reopen and erase again, and record that it happened. On macOS and Linux this should not occur. The backup file is **not encrypted** on any system; delete your test copies afterwards.

**Record:** result ______ system ______ steps failed ______

## SIGNIN: sign-ins are encrypted on your computer

**Prerequisites:** an installed build, a throwaway login on any website, Windows first.

To list the sign-in files, run one of these (the folder is different if your computer once ran DoneOnce):

```
Windows (PowerShell):  Get-ChildItem "$env:APPDATA\dohoro\data" -Filter "browser-profile*"
macOS:                 ls -d ~/Library/Application\ Support/dohoro/data/browser-profile*
Linux:                 ls -d ~/.config/dohoro/data/browser-profile*
```

**Steps**
1. **Teach**, type the site's address, **Sign in first**, sign in, **Close browser**. Wait ten seconds and list the files.
2. Open the Dohoro browser again the same way. You should still be signed in. **Leave it open** and quit Dohoro (close the Dohoro window; on macOS use Quit). Wait one minute and list the files. On Windows, repeat this step ten times with your antivirus switched on, listing the files each time: CI machines do not have the programs your computer runs.
3. Open the Dohoro browser again, leave it open, and sign out of Windows (or shut down) without quitting Dohoro. Sign back in and list the files **before** opening Dohoro. Then open Dohoro, wait ten seconds and list them again.
4. Open Dohoro twice quickly: quit, and click its icon again at once.
5. Windows only, on a user account that has never run Dohoro (or after moving `%APPDATA%\dohoro` aside): install, open, and as soon as the window appears end every Dohoro process in Task Manager. Open it again. Settings must still say passwords are protected.

**Expected:** after steps 1 and 2 there is `browser-profile.enc` and **no** `browser-profile` folder. In step 3 Windows may not give Dohoro time to finish, so a plain folder before opening is possible: record it; after opening Dohoro it must be encrypted again and you still signed in. Step 4 ends with Dohoro open.

**Fail if** a `browser-profile` folder remains after step 1 or 2, or after Dohoro has started again in step 3, you are signed out unexpectedly, or step 4 ends with nothing open.

**Evidence to collect:** the file listings (names only), `data/logs/app.log`.

**Platform differences:** Linux without a keyring cannot encrypt; Settings must say so, and a plain folder is then expected.

**Record:** result ______ system ______ steps failed ______

## UPGRADE: 0.8.6 to this build

**Prerequisites:** one computer without Dohoro data, the public [0.8.6 release](https://github.com/dikshant-exe/dohoro/releases) installer and this build's installer. No real accounts needed.

**Steps**
1. Install 0.8.6. Teach or import a workflow, run it on the sample list, leave at least two drafts waiting.
2. Write down the number of workflows, runs and drafts. Quit.
3. Copy the data folder (**Help, Open data folder**) somewhere safe.
4. Install this build over it. Open it.
5. Compare the numbers. Approve one draft and press **Deliver (simulation)**.
6. Windows and macOS: before step 3, save a throwaway AI key in Settings. After step 4, Settings must still show it as saved, with no password store warning.

**Expected:** same numbers, the draft is delivered to the sample mailbox. **Fail if** anything is missing, the app does not open, or a second copy with empty data appears.

**Evidence to collect:** the two installers' file names, the counts, a listing of the `data` folder before and after (names only), `server.log` if anything fails.

**Platform differences:** Windows installs over the old version; try the Portable build separately if you use it. On macOS drag the new app over the old one and choose **Replace**. On Linux there is nothing to install over: run the new AppImage; the data folder is shared.

**Record:** result ______ system ______ before (workflows/runs/drafts) ______ after ______

## GMAIL: real Gmail

**Keep secrets out of evidence:** use a throwaway account, crop account names from screenshots, never screenshot a password field, and search `app.log` and `server.log` before sharing them.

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

**Evidence to collect:** screenshots of the sign-in result, the received message (headers hidden), the Email page after sending, and `data/logs/app.log` searched for the app password (it must not be there).

**Platform differences:** the sign-in is the same on every system; only where the password is encrypted differs (see Installation). On Linux without a keyring it is stored unencrypted, and Settings must say so.

**Record:** result ______ steps failed ______ error text (no secrets) ______

## OUTLOOK: Outlook.com, Hotmail, Live

**This is expected not to work.** Microsoft [requires OAuth2](https://support.microsoft.com/en-us/outlook/pop-imap-and-smtp-settings-for-outlook-com) for Outlook.com SMTP, and Dohoro signs in with a password only. The check confirms that Dohoro fails safely and says so.

**Prerequisites:** a throwaway Outlook.com account.

**Steps:** Settings, **Outlook** button; read the warning; enter address and password; save; **Test sign-in**. Then prepare, approve and send one email to yourself.

**Expected:** the warning is visible, sign-in fails with a readable error, and the email is **not** marked sent. **Fail if** it is marked sent but does not arrive, or a secret appears. If it unexpectedly works, report that, because the documentation is then wrong.

**Work or school Microsoft 365:** password SMTP depends on your administrator. If you have such an account and permission to test it, use server `smtp.office365.com`, port 587, "Encrypted from the start" off, and follow the GMAIL steps 2 to 5. Record it separately; a pass for one organisation says nothing about others.

**Evidence to collect:** a screenshot of the warning and of the error, and the message's state on the Email page.

**Platform differences:** none expected.

**Record:** result ______ account type ______ error text ______

## AI: real AI service

**Prerequisites:** an OpenAI-compatible service with a key and a spending limit, or a local one (for example Ollama, no key). A saved workflow.

**Steps**
1. Settings, AI: API address, model, key. **Save AI service**.
2. Email page: load a list, type a purpose, **Draft with AI**.
3. Open a workflow, **Explain this workflow**.
4. Set a wrong key, repeat step 3. Then set a wrong address, repeat again.

**Expected:** 2 fills subject and message, sends nothing. 3 describes the real steps. 4 shows a plain error without the key, and the rest of the app keeps working. **Fail if** the key appears anywhere, the app hangs for more than two minutes, or an email is sent.

**Evidence to collect:** service and model names, screenshots of the draft, the explanation and each error, and a search of `app.log` for the key.

**Platform differences:** none expected. A local service (Ollama) must be running on the same computer. **Supported:** only services with an OpenAI-compatible `/chat/completions` address; a provider with its own format will not work.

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

**Evidence to collect:** the workflow exported as a file (check it holds no password), screenshots of the review screen, the run page and the site's own record of what changed.

**Platform differences:** uses your installed Chrome or Edge. Repeat on a second system if you ship there.

**Record:** result ______ site type ______ rows right/wrong ______ notes ______

## MCP: a desktop MCP client

The official MCP SDK client and the `mcp-remote` bridge (0.20.0) have been tried against Dohoro: both connected, listed the six tools and prepared a run. **No end-user application has.** The settings below come from each vendor's documentation; if a client rejects them, that is a finding.

**Prerequisites:** Dohoro open, one reviewed workflow, one client. Settings, Agents: **Create key** with "see" and "prepare". Use `http://127.0.0.1:47821/api/mcp`.

- **Claude Code** ([docs](https://code.claude.com/docs/en/mcp)): `claude mcp add --transport http dohoro http://127.0.0.1:47821/api/mcp --header "Authorization: Bearer dhk_..."` (this stores the key in the client's configuration).
- **VS Code** ([docs](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)), in `mcp.json`: `{"servers":{"dohoro":{"type":"http","url":"http://127.0.0.1:47821/api/mcp","headers":{"Authorization":"Bearer dhk_..."}}}}`
- **Claude Desktop**, through the `mcp-remote` bridge (needs Node.js), in `claude_desktop_config.json`: `{"mcpServers":{"dohoro":{"command":"npx","args":["-y","mcp-remote@0.20.0","http://127.0.0.1:47821/api/mcp","--header","Authorization:${DOHORO_KEY}","--transport","http-only","--allow-http"],"env":{"DOHORO_KEY":"Bearer dhk_..."}}}}`. This downloads a third-party package that will see your agent key.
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

**Evidence to collect:** the client's tool list, Settings, Agents, Recent activity, and the refusal messages. Cover the agent key in screenshots.

**Platform differences:** the client's configuration file is in a different place per system; follow the vendor's page. The address is the same everywhere. A client that runs in a container, WSL or a remote machine cannot reach `127.0.0.1` on your desktop; record that as unsupported, not as a bug.

**Record:** result ______ client and version ______ error text ______

## BROWSER: your own Chrome and Edge

**Prerequisites:** one computer (or account) with only Chrome, one with only Edge.
**Steps:** on each, run the sample list from WIN step 3. **Expected:** it runs. **Fail if** Dohoro cannot find the browser or rows fail. **Evidence to collect:** browser name and version, a screenshot of the finished run.

**Platform differences:** Edge only is the normal case on Windows. On Linux use Google's or Microsoft's own package; Flatpak or Snap browsers may not be found.

**Record:** Chrome ______ Edge ______

## PROXY: company web proxy

**Prerequisites:** a network that requires a plain `http://` proxy, and its address from your IT team. `https://` and SOCKS proxies, PAC files and system proxy settings are not supported.
**Steps:** set `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` before starting Dohoro, then do SITE steps 1 to 3. **Expected:** pages load; private addresses you did not allow stay blocked. **Fail if** pages do not load or a blocked address opens. **Evidence to collect:** the variables you set with the proxy address hidden, and what loaded or was blocked.

**Platform differences:** set variables with `setx` or System Properties on Windows, `launchctl setenv` for apps started from the macOS Dock, and in the terminal that starts the AppImage on Linux.

**Record:** result ______ proxy type ______

## LEGAL: lawyer review

**Prerequisites:** `docs/terms.html`, `docs/privacy.html`, `src/lib/legal.ts`. **Steps:** a qualified lawyer reads them for your country. **Expected:** approval or written changes. **Fail if** unreviewed. **Evidence to collect:** the reviewer's written answer.

**Platform differences:** none; the law depends on your country, not the system.

**Record:** reviewer ______ date ______ outcome ______

## SIGN: code signing

**Prerequisites:** a Windows code-signing certificate and an Apple Developer account. **Steps:** add the secrets listed in [RELEASE_BLOCKERS.md](RELEASE_BLOCKERS.md) (items 7 and 8) to the repository; re-run CI; repeat WIN and MAC. **Expected:** no unknown-publisher warning; on macOS `spctl -a -vv /Applications/Dohoro.app` says accepted. **Fail if** a warning remains. Signing has never run. **Evidence to collect:** the output of `signtool verify /pa /v <file>` on Windows and `spctl -a -vv` on macOS.

**Platform differences:** Windows and macOS need separate certificates. Linux has no signing step here; compare checksums instead.

**Record:** result ______

## Release decision
Merging pull request 8 builds the installers into a **draft** release that only you can see. Check the drafted files, and press "Publish release" only once every check marked "yes" above reads pass. After publishing, compare each download with `SHA256SUMS.txt` (`Get-FileHash <file>` on Windows, `shasum -a 256 <file>` elsewhere). The project page also needs GitHub Pages turned on (Settings, Pages, branch `main`, folder `/docs`), a description and topics.

## Network filter: what it does and does not do
- Every page the automation browser opens goes through a small filter on this computer, protected by a random password. It refuses private and local addresses (your router, company intranet, Dohoro itself, cloud metadata) unless that exact site is one you typed or allowed.
- It does **not** block public internet sites (ads, analytics), and a site you allowed can see what you type into it.
- A site name you allowed that turns out to point at this computer is refused.
- Through a company proxy, the proxy (not Dohoro) makes the final connection, so Dohoro can check the name but not the final address.
