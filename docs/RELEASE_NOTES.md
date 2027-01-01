## New in 0.9.0 (release candidate)

- **Mac downloads:** the app now carries a complete ad hoc signature. Earlier Apple chip builds did not, and macOS is likely to have called them damaged.
- **The Dohoro browser is no longer handed** the key that unlocks saved passwords or the access token.
- **Altered backups are checked harder:** the database is rebuilt from this version's own layout, and stored values that the app could not read are refused.
- **Backups need less memory** to make and to check.
- **Reopening while Dohoro is closing** now starts it again instead of doing nothing.
- **Shutting down or signing out of Windows** now asks Dohoro to close properly. Not yet checked on a real computer.
- **An email that is being sent** can no longer be changed or rejected part-way, and a change that already ran can no longer be rejected afterwards.
- **Assistants connected over MCP** can prepare a run without describing how columns match, and get a readable error if they describe it wrongly.
- **Importing several workflows at once** no longer fails because the database is busy.
- **Backups you can rely on:** a restore after a crash no longer risks a damaged database, and large or unfinished data no longer makes a backup that cannot be restored.
- **Email is safer after problems:** an approval left over from a crash, cancel or delete can no longer be sent later, and if the mail server cannot be reached the unsent emails stay approved for you to try again.
- **Runs behave as told:** approving a draft no longer undoes Pause, a cancelled run stays cancelled, and one page that hangs no longer fails every row after it.
- **CSV files must be UTF-8** (in Excel, "CSV UTF-8"), with at most 200 columns and 10,000 lines.
- **A second download with the same name** is saved as `name (2)` instead of replacing the first.
- **Saved sign-ins** are kept when the keychain is unavailable for one start, and are encrypted when you quit with the Dohoro browser open.
- **Windows could lose its encryption key:** if the app was force-closed within seconds of its very first launch, passwords and sign-ins stayed unencrypted from then on. Fixed; the first launch can take a few seconds longer. If Settings says no secure password store on Windows, see Troubleshooting.
- **Sign-ins on Windows:** a file another program is holding (as antivirus scanners do) is waited for instead of being dropped. Quitting can now take up to 45 seconds if the browser is slow to close.
- **Deleting really deletes:** a deleted run takes its downloaded files with it, a deleted workflow its teaching recording, and the database is rebuilt so the text does not linger in the file.
- **A damaged database is explained:** Dohoro names the file, says how to recover, and leaves it untouched.
- **Shared workflows carry less:** the part of an address after `?` or `#` is removed on export, except placeholders and `#/` page routes. Check an imported workflow that relied on it.
- **More secrets masked while recording:** card codes, PINs and one-time codes.
- **Restored approvals are always reset**, and a half-unpacked sign-in folder can no longer replace the good copy.
- **First-run agreement** keeps the keyboard inside it and cannot be dismissed with Escape.
- **Node.js 22.13 or newer** is needed to run from source.
- **Restore is stricter and survives interruption:** a backup that Dohoro could not open (for example from a newer version) is refused up front; a restore cut off part-way finishes next time; two uploads no longer disturb each other.
- **Restore works on Windows.** It could fail with a file-permission message.
- **Erase removes database copies too.**
- **Pressing Send twice** no longer cancels the send.
- **Closing while starting** now really quits.
- **Long lists use less memory:** the automation browser is restarted every 50 rows.
- **Smaller installers:** an unused image library is no longer shipped.
- **Accessibility:** contrast, target size and narrow-screen fixes on pages with data.
- **Email accounts:** Outlook.com, Hotmail and Live addresses do not work, because Microsoft requires OAuth. Settings now says so.
- **Updates:** Electron 45.8.2 and other patch releases.
- **New interface and website:** every screen redesigned; the review screen says what you approve, why, and what happens either way.
- **Approvals and results are now accurate:** rejecting every draft ends a run as "Rejected"; runs with blocked or failed rows are no longer reported as completed; a cancelled run's drafts cannot be approved, delivered or sent, and it cannot be resumed; a draft is delivered once; editing a draft keeps its recipient and attachment.
- **Sign-in when run from source:** every request now needs a key. Before, other accounts on the same computer could read and change your data. The desktop app is unaffected.
- **Repair is stricter:** only a failed step of a stopped run can be skipped or replaced, and skipping continues that row.
- **App icon:** installers show Dohoro's icon.
- **Resume is no longer lost:** pressing Resume while a paused run was still stopping did nothing.
- **Cancel really stops a list:** unstarted and in-progress rows are closed, and closing the browser no longer marks the run failed.
- **MCP client compatibility:** the official MCP SDK client can now list workflows; ping and notifications answer correctly.
- **Restore and backup:** a failed restore puts your data back, and a backup that could not be restored is not offered.
- **Large lists are much faster:** runs load only what they need.
- **Loading problems are said plainly** instead of an endless "Loading…" or an empty list.
- **Page repair works on screen:** the replacement-target buttons were never shown before. Hidden controls are not suggested.
- **CSV:** a quote that is never closed is reported instead of silently swallowing the rows after it.
- **Restore:** drafts already sent stay as history instead of returning as pending items that could not be decided.
- **Settings damage stops email:** if your settings file is damaged, Dohoro keeps a copy, tells you, and will not send email until you confirm.
- **Attachments are locked at approval:** an attachment that changes after you approved the email is not sent.
- **Stricter app shell and page policy:** Electron fuses set, scripts need a per-request nonce, only `main` can publish a release.
- **Pages cannot reach your private network:** the automation browser now connects through a built-in filter that refuses private and local addresses (your router, company intranet, Dohoro itself) unless you allowed that site. Redirects, frames and WebSockets included.
- **Safer restore:** backups that unpack to far more data than they should, hold too many files, or use odd file names are refused.
- **No local paths in error messages:** errors shown in the app or returned by the API no longer include folder paths or raw database wording.
- **Company proxies:** if `HTTP_PROXY`, `HTTPS_PROXY` or `NO_PROXY` are set, the automation browser's filter uses them. System proxy settings are not read yet.
- **Large files:** a CSV of up to 5000 rows now saves reliably (before, anything over about 3000 rows failed). Header-only files and binary files are refused with a plain message.
- **Security (second independent review):** restored backups are checked and hardened like imported workflows; imported workflows ask before typing into pages that are not the sample portal; agents no longer see example values from teaching; a sent email cannot be removed and sent again; odd access tokens get a refusal instead of an error; more routes are rate limited; only declared inputs reach a run; data folders are private to you; the desktop window blocks redirects. See `docs/SECURITY_AUDIT.md`.
- **Checks:** a new CI workflow builds installers for Windows, both Mac types and Linux on every branch and pull request, starts each packaged app twice to prove saved data survives, and verifies checksums and the bill of materials. Signing and notarization are ready to switch on when certificates are added (see `docs/RELEASE_BLOCKERS.md`).
- **Docs:** guides for workflows and CSV, email and AI, MCP, and development; product and security audits; release verification, checklist and blockers.
- Repository renamed to `dohoro`; links and site metadata updated; `robots.txt` added.
- Still unsigned and not tested against real mail or AI providers, real websites, or an end-user MCP client such as a desktop assistant.

### Upgrading from 0.8.6

Quit Dohoro, copy the data folder (**Help, Open data folder**) somewhere safe, then install over the old version. On CI runners a healthy Windows installation kept its key, saved AI key, sign-in, workflow and stop list. Upgrading while Dohoro is running was not tried.

If Settings says no secure password store, or that the saved key cannot be read, upgrading alone does not repair it: follow [Troubleshooting](TROUBLESHOOTING.md). Saved passwords and sign-ins locked with a lost key cannot be recovered.

### Known limitations

- Tested only on CI runners, never on a real computer.
- The database and backups are not encrypted. Backups hold no passwords, AI key or sign-ins.
- Sign-ins are ordinary files while the Dohoro browser is open, and until the next start after a crash or if files are still held about 30 seconds after quitting begins.
- The database library can crash on Windows as a process ends (see [Release blockers](RELEASE_BLOCKERS.md)).

## New in 0.8.6

- Documentation only: a launch checklist of the steps only the owner can do, and an up-to-date feature checklist. It also records that the legal pages still have no contact method, which the owner must add.

## New in 0.8.5

- More testing only: a row that failed is now tested end to end, rerun by itself, and shown to succeed.

## New in 0.8.4

- **An agent sees only its own runs:** runs prepared through an agent key are tagged with that agent. An agent key can read the status, outputs and cancel only runs it prepared, never yours or another agent's. Your own access sees everything. Runs made before this update belong to no agent, so agent keys cannot see them.

## New in 0.8.3

- **Each agent key has its own request limit** (120 a minute), so one noisy tool cannot block the others.

## New in 0.8.2

Fixes from an independent security review of the code.

- **Saved passwords can no longer be lost:** if the secure key was unavailable, an unrelated save (accepting terms, changing a limit, adding an agent key) could erase the saved mail password or AI key. Locked secrets are now kept as they are, and settings are written safely (new file, then swapped in).
- **A restored backup arrives with nothing approved:** workflow reviews, approved emails and review items go back to "needs review", an email that was mid-send is marked uncertain, and a backup whose database contains triggers or views is refused. A bad upload no longer destroys an earlier good one, and the upload size is enforced while reading.
- **Checks before every step:** Dohoro confirms the page is still on an allowed site before it acts, and after a failure. Frames only count when every frame above them is from the same site.
- **More file types blocked from download** (shortcuts, disk images, scripts, help files), including names with trailing dots or spaces.
- **Activity log:** entries are length-limited, and one damaged line no longer hides the rest.
- **Agent batches:** the row limit now applies to runs prepared by an outside agent too, and a failed preparation leaves no half-made run.
- **Sign-in storage:** the encrypted copy is read back and checked before the plain folder is removed, and a half-finished unlock can never replace the complete encrypted copy.

Known limits: the download size cap is checked after the browser has saved the file;

## New in 0.8.1

- **Drag and drop:** a new step can drag an item onto a drop area. Add it in the editor; it asks for approval by default. It cannot be recorded yet.
- **Rerun several rows at once:** tick rows on a run page and press "Rerun selected". Rows that would not change are left alone, with a reason.

## New in 0.8.0

- **A key for each outside agent (Settings → Connected agents):** create a key per tool, choose what it may do, and remove it any time. A key is shown once and works only for the agent endpoint, never for the rest of Dohoro. The activity log names the agent.

## New in 0.7.9

- **Captchas:** when a page asks you to prove you are a person, Dohoro says so and pauses instead of reporting a broken workflow. It never tries to solve them.
- **Verify your download:** releases now include a checksum list and a software bill of materials. See the README. Installers are still not code-signed.

## New in 0.7.8

- **Allowed sites can be edited** (workflow page, Policy tab): add a site such as a sign-in page, or stop allowing one. Only web addresses are accepted, and the server checks them too.

## New in 0.7.7

- **Stays on the sites you allowed:** if a click takes the page to a site the workflow does not allow, Dohoro stops and blanks the tab instead of carrying on there. For sign-in pages on another site, add that site to the workflow's allowed sites.

## New in 0.7.6

- **Frames and tables:** steps can now use buttons and fields inside a frame from the same site (frames from other sites are never touched), and "read" steps return a table as rows or a list as items.
- More automated tests of the screens (home, library, editor, mailbox, run page).

## New in 0.7.5

- **Back up and restore (Settings):** download one file with your workflows, history, emails and uploaded files, and restore it later. A restore is checked first, takes effect when Dohoro next starts, and your earlier data is kept as a copy. Passwords, keys and website sign-ins are not in a backup.

## New in 0.7.4

- **Accessibility:** a "Skip to content" link, labelled fields in the workflow editor, and step reorder arrows that are real buttons (they were nested inside another button). An automated accessibility scan now runs with every test.

## New in 0.7.3

- **Safety limits (Settings):** at most 100 emails a day and 500 rows per file run by default. Sending stops at the limit and the rest stay approved.
- **Connected agents (MCP):** choose whether other AI tools may see, prepare or cancel runs, and see a log of what they did. They still cannot send email or approve anything.

## New in 0.7.2

- **Pages that load slowly:** steps now wait a few seconds for a button or field that appears late, instead of failing at once.
- **Pop-ups and confirmations are handled safely:** a page asking "Really delete?" is cancelled and the step is reported as not done. Dohoro never answers it for you. Windows a page opens by itself are closed and reported. Links that open a new tab open in the same tab.
- Frames, drag and drop and captchas are still not supported, and the docs say so.

## New in 0.7.1

- **Website sign-ins are encrypted on disk** while the Dohoro browser is closed, using the same operating-system key as your saved passwords. While the browser is open, or after a crash until the next start, the files are readable. Without a secure store nothing is encrypted and Settings says so.
- **Safer downloads:** files over 50 MB are not kept, and program files (.exe, .msi, .sh and similar, including hidden second extensions) are never saved.
- A new test covers a run that was interrupted by a crash, and a troubleshooting guide was added.
- Privacy notice updated to match.

## New in 0.7.0

- **Saved passwords are encrypted.** In the desktop app your email password and AI key are locked with a key held by your operating system (Windows, macOS Keychain, Linux Secret Service). Older saved passwords are locked automatically. If your computer has no secure store, Settings says passwords are not encrypted instead of pretending.
- **Tighter desktop window:** pages get no camera, microphone or location, and embedded web views are blocked.
- **Safer "unclear save" check:** when a save gets no confirmation, Dohoro now waits a few seconds for a slow save to appear before deciding a retry is safe.
- Privacy notice updated to match (you will be asked to agree again).

## New in 0.6.1

- **Example packages now run anywhere:** an example made on another port is pointed at your own sample portal when imported. Before, it could not run in the desktop app.
- A second example package: read a client's name from the portal (read only).
- Updated the checklist and the "what is proven" table so they match what is built.

## New in 0.6.0

- **Faster with a lot of history:** the database now has indexes.
- **Abuse limits:** guessing the browser extension's pairing code, or looping on send, erase or AI, now gets "too many requests".
- **Error log:** problems are written to `logs/app.log` in your data folder (secrets are removed), so they can be explained later.

## New in 0.5.2

- Updated the styling and database tools to their latest versions. Nothing changes for you.

## New in 0.5.1

- **Email myself a test:** a button in Settings that sends one email to your own address, so you can check your email account works.
- Fixed faint text in the sample portal header.

## New in 0.5.0

- **New name: Dohoro** (Nepali for "again"). It was called DoneOnce, which another product already uses. Your saved data carries over.
- **Repeat:** run a workflow every day or week while the app is open. Steps that ask first still wait for you.
- **Erase my data:** one button in Settings.

## New in 0.4.0

**Security**
- A shared workflow can no longer open files on your computer or control Dohoro itself, and every click in it asks first.
- The desktop app now needs its own private token for everything, so other accounts and programs on your computer cannot use it.
- Exported results cannot run as spreadsheet formulas. Odd input is rejected cleanly.

**Legal and email**
- Terms of use, privacy notice and third-party licences, with a short agreement the first time you open the app.
- "Do not email" list, and an optional unsubscribe line.

## Fixed in 0.3.1

Safety fixes. Please update.

- A cancelled run can no longer be approved and submitted
- Repairing a step never repeats a change that may already have happened
- A rejected or edited draft no longer stays queued as an email
- On real websites, more buttons ask before clicking
- The same email is not queued twice
- Fixed a list run that could loop after a restart, and a step that could stay "running"
- Exported workflows no longer contain what you typed
- Attachments over 10 MB upload correctly

## New in 0.3.0

- History page: search, filter and delete past runs
- Delete and rename workflows
- CSV template download and "Run again"
- Stop an email batch partway, download the results, clear sent mail
- Sign out of all websites from Settings
- Notification when something is waiting for approval
- Fixes: bad input no longer crashes the server, clearer error messages, phone-sized screens, a banner when the app can't be reached

## Which file?

| Computer | File |
| --- | --- |
| Windows | `Dohoro-Setup-….exe` |
| Mac with Apple chip (M1 or newer) | `…-mac-arm64.dmg` |
| Older Intel Mac | `…-mac-x64.dmg` |
| Linux | `….AppImage` |

You also need **Google Chrome or Microsoft Edge** installed.

The app is not code-signed, so your computer will warn you the first time:

- **Windows:** "More info" → "Run anyway".
- **Mac:** open it once, then System Settings → Privacy & Security → "Open Anyway".
- **Linux:** `chmod +x Dohoro*.AppImage` first.
