# Windows test plan: 0.8.7 key-loss hotfix

Code under test: branch `hotfix/0.8.7-key-loss`, commit `ee9ecd6641e06bee8b6c7e5c9642dbaa4ecb61eb`. Baseline: the public 0.8.6 installer.
Passing this plan is needed before external testing. It does not by itself make 0.8.7 ready to release.

## Test environment

Use made-up data only. Never do this on an account that already has Dohoro data you care about.

- **Preferred:** a physical Windows 10 or 11 computer with a **new local user account** made for this test. Delete the account and its files afterwards.
- **Also useful, not a replacement:** a Windows virtual machine with a snapshot taken before step 0. Restore the snapshot between cases. A virtual machine is not real hardware, so record which one you used.
- Have Chrome or Edge installed.

## Get the two installers

No 0.8.7 installer has been uploaded anywhere.

1. Download `Dohoro-Setup-0.8.6.exe` and `SHA256SUMS.txt` from the [v0.8.6 release](https://github.com/dikshant-exe/dohoro/releases/tag/v0.8.6). Check it: `Get-FileHash .\Dohoro-Setup-0.8.6.exe` must match the line in `SHA256SUMS.txt`.
2. Build 0.8.7 on a separate build machine or account (Git and Node 22 needed):

```
git clone https://github.com/dikshant-exe/dohoro
cd dohoro
git checkout ee9ecd6641e06bee8b6c7e5c9642dbaa4ecb61eb
npm ci
npm run desktop:dist
Get-FileHash release\Dohoro-Setup-0.8.7.exe
```

3. Copy both installers to the test account and note the 0.8.7 hash. The installers are unsigned, so Windows will warn. Record what it says.

## Where things are

| What | Path |
|---|---|
| Program | `%LOCALAPPDATA%\Programs\dohoro\Dohoro.exe` |
| Data folder (**Help, Open data folder**) | `%APPDATA%\dohoro` |
| Our key | `%APPDATA%\dohoro\vault.key` |
| Electron's key | `%APPDATA%\dohoro\Local State` |
| Logs | `%APPDATA%\dohoro\server.log`, `%APPDATA%\dohoro\data\logs\app.log` |

Between cases: uninstall, then delete `%APPDATA%\dohoro`.

**"Protected"** below means Settings shows no warning about a secure password store, and `vault.key` exists.

## Cases

### 1. Clean install, forced close straight away (do it 5 times)
1. Install 0.8.7. Open it. As soon as the window appears, end every `Dohoro` process in Task Manager.
2. Open it again and look at Settings.

**Pass:** protected all 5 times. The first start may take up to about 30 seconds.

### 2. Clean install, power cut or restart
1. Install 0.8.7, open it, and as soon as the window appears choose Windows **Restart**.
2. Open Dohoro.

**Pass:** protected. If this is a virtual machine, repeat once with a hard power-off.

### 3. Healthy 0.8.6 upgraded to 0.8.7
1. Install 0.8.6, open it, wait one minute, quit, reopen. It must be protected; if not, clean and start again.
2. Import the sample workflow (or teach one), review it, prepare and run it so that history has a run and a draft.
3. In Settings save a throwaway mail account and AI key, and add a do-not-email address. Press **Test sign-in** if you have a test mailbox.
4. Open the Dohoro browser, sign in to a throwaway website account, close the browser. Quit.
5. Copy the data folder somewhere safe. Record `Get-FileHash $env:APPDATA\dohoro\vault.key`.
6. Install 0.8.7 over it. Open it.

**Pass:** the program file's version is 0.8.7; `vault.key` has the same hash; protected; workflow, run, draft and do-not-email list unchanged; mail password and AI key still shown as saved and working; the website still signed in.

### 4. Already affected 0.8.6 upgraded to 0.8.7
1. Install 0.8.6, open it, end it in Task Manager as soon as the window appears, open it again. It should now warn that there is no secure password store. If it does not, clean and try again (up to 10 times) and record the count.
2. Save a throwaway AI key, quit, record the hash of `vault.key`.
3. Install 0.8.7 over it.

**Expected:** still warns; `vault.key` unchanged; the AI key still works. **Upgrading alone does not repair it.**

4. Quit. Rename `vault.key` to `vault.key.old`. Open Dohoro.

**Pass:** protected; after a restart the AI key still works; a new website sign-in survives quitting and reopening. The warning text in 0.8.7 is the old one and does not tell the user to do this.

### 5. Locked data is not destroyed when the key cannot be read
1. From a healthy case 3, quit and copy the data folder.
2. Rename `Local State` to `Local State.bak`. Open Dohoro, change the do-not-email list, quit. Do not open the Dohoro browser during this step: 0.8.6 code sets sign-ins it cannot open aside as a `.unreadable` file.
3. Delete the new `Local State` and rename `Local State.bak` back. Open Dohoro.

**Pass:** while the file was away nothing was silently replaced; afterwards `vault.key` has its old hash and the saved AI key, mail password and sign-in work again. This behaviour is 0.8.6's, which the hotfix does not change: **if it fails, record it as a blocker** and restore the copy.

### 6. Normal quit and restart
Open and close Dohoro 20 times, some with the Dohoro browser open, some right after start-up.

**Pass:** always starts, stays protected, no `Dohoro` process left in Task Manager. 0.8.7 does **not** encrypt sign-ins if you quit with its browser open; record what `%APPDATA%\dohoro\data` contains.

### 7. Antivirus on
Repeat cases 1 and 3 with the computer's usual antivirus active. Record which one.

### 8. Back up and restore
1. From a healthy case 3, upload a made-up file. **Settings, Download backup**.
2. Change something that is in a backup: add a workflow and upload a second file.
3. **Restore from a backup file**, choose the download, and check nothing has changed yet. Quit and reopen.

**Pass:** the workflows and files are as they were at step 1; passwords, AI key, do-not-email list and website sign-ins are as before; the data folder has a `data\before-restore-…` folder holding what was replaced.

### 9. Restore that cannot be applied
1. Stage a restore as in case 8, then quit.
2. Hold the database open with another program: in PowerShell, `$f = [IO.File]::Open("$env:APPDATA\dohoro\data\doneonce.db", 'Open', 'Read', 'ReadWrite')`.
3. Open Dohoro, check, quit. Then `$f.Close()` and open it again.

**Pass:** at step 3 your current workflows and files are all there (the app does not say the restore failed; `data\logs\app.log` does). After closing the handle, the next start applies the restore.

### 10. Restore with antivirus on
Repeat case 8 three times with antivirus active. Record any failure message: a scanner briefly holding a new file could still block the step that sets the restore aside.

## Record for each case

Result, date, Windows version and edition, physical or virtual, antivirus, installer hashes, and for any failure the two log files and a folder listing (names only). Never attach `vault.key`, `Local State`, `settings.json`, the database or a sign-in folder.

## Stop and report if

- Any case ends with a lost key, missing data or a credential that no longer works.
- The app does not start after an upgrade.

## Not covered

Portable build, macOS, Linux, upgrading while Dohoro is running, Windows domain or roaming accounts, and password reset of the Windows account.
