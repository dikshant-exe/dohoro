# Security audit

Scope: the Dohoro source on branch `release/dohoro-v1` (from v0.8.6). Methods: reading the code, automated security tests, `npm audit`, an independent read-only review by a separate reviewer at 0.8.1 (12 findings, all fixed in 0.8.2 to 0.8.4 except those listed under "Open"), and a configuration review of the desktop shell in this pass. This is not a penetration test and not a third-party audit.

## Controls and where they are verified

| Area | Control | Test |
|---|---|---|
| Local service | Binds to 127.0.0.1. Requests must carry a loopback Host header. Writes must be same-origin. Every request but the health check needs the token or a signed-in session, in every mode (compared in constant time). | `strict`, `hostile` |
| Agent access | `dhk_` keys, shown once, SHA-256 fingerprint stored, valid only for `POST /api/mcp`, per-agent scopes (read, prepare, cancel) plus global switches, per-agent run isolation, audit log without argument values, 120 requests a minute per key | `mcp`, `strict` |
| Approval | Checked on the server, bound to a hash of the exact content and recipient, invalidated by any edit, refused after cancel, imported steps that act always ask | `safety`, `email`, `hostile` |
| Secrets | Mail password and AI key sealed with AES-256-GCM (standard library crypto, no custom algorithm). In the desktop app the key comes from the operating system's secure store (Electron safeStorage). An unreadable secret is kept, never overwritten. | `strict` |
| Website sign-ins | Browser profile folder is encrypted into one file while the browser is closed; the encrypted copy is read back and checked before the plain folder is removed; a half-finished unlock never replaces it. | `strict` |
| Recording | Password fields, cookies and authorization headers are not recorded. Fields whose type or name looks secret (password, key, token, one-time code, card, PIN and similar) are masked, in the app and again on the server. A secret typed into a field with an unrelated name **is** recorded: check the steps | `unit`, `strict`, `e2e` |
| Automation browser | Cannot open Dohoro itself or any private or local address unless you allowed it (filtering proxy, see below); only allowed sites; stops if a step leaves them; checked before each step; popups kept in the same tab; downloads: dangerous types blocked, 50 MB cap | `engine`, `downloads`, `hostile` |
| Imports and restores | Package schema validation, path traversal refused, size caps, restored databases with triggers or views refused, approvals removed so everything is reviewed again | `hostile`, `backup` |
| Web hardening | Content-Security-Policy with a fresh nonce per request (scripts need the nonce; no inline script without it), frame-ancestors none, X-Frame-Options DENY, nosniff, no referrer | `hostile`, `a11y` |
| Desktop shell | contextIsolation on, nodeIntegration off, sandbox on (**not always on Linux**, see Open items), webview off, no preload or IPC channels, permissions denied except copy and notifications, navigation and redirects locked to the local address, Electron fuses set (RunAsNode, NODE_OPTIONS and inspect flags off; app loads only from the packed archive) and read back from the built app on all four platforms in CI, external links open in the normal browser | Read in `electron/main.cjs`; packaged smoke test |
| AI | Replies are data checked against a schema; redirects refused; only names sent | `unit` |
| Logs and error text | Errors logged without secrets; audit log stores argument names only; people and API callers never see local file paths or raw database errors | `strict`, `mcp`, `safe-text` |

## What is encrypted, where, and the limits

- Mail password and AI key: encrypted in `settings.json`. If the vault key is missing (for example a different user account), the values cannot be read and you must enter them again; they are not destroyed by other settings changes.
- Website sign-ins: encrypted in `browser-profile.enc` **only while the browser is closed**. While a recording or run has the browser open, the sign-in data is in a normal folder on disk. After a crash it stays there until the next start.
- The database (workflows, runs, CSV rows, outputs) is **not encrypted**. It is protected only by your operating system's file permissions.
- Backups are **not encrypted** and contain your run data. Treat them like the database. They hold the database and uploaded files only: no settings, mail password, AI key or website sign-ins.
- The local service is protected by a token and loopback binding, not by encryption (plain HTTP on 127.0.0.1).
- Exported workflow packages exclude credentials, sign-in state and run data. Since 2026-12-26 the query and fragment of addresses are removed too (`{{placeholders}}` and `#/` routes are kept). The address path, step labels, fixed text you chose to keep and allowed sites are exported: read a package before sharing it.

## Second independent review (0.9.0)

A separate reviewer read the code without being told what the first review found. Result: no critical or high issues; 11 findings (2 medium, 9 low). Fixed in this release, each with a test where it can be tested:

| Finding | Fix |
|---|---|
| Medium: an imported workflow could type your run values into a page of its own choosing with no prompt | Imported workflows that go beyond the sample portal now ask before every typing step too (`hostile.test.ts`) |
| Medium: a restored backup skipped the import checks (unchecked specs, hostile patterns, steps without approval) | Every stored workflow in a backup is validated and hardened like an import; a backup holding an invalid workflow is refused (`backup.test.ts`) |
| Agents could read the example values you typed while teaching, through `describe_workflow` | Examples, column names and help text are removed from agent replies, as in exports |
| A non-ASCII token header could cause a server error | Tokens are compared as fixed-length digests (`hostile.test.ts`) |
| Rate limits missed the inbox send routes | Added |
| An already-sent email could be removed and sent again | Rows for sent or uncertain messages cannot be removed (`backup.test.ts`) |
| The inbox send path skipped the address and subject checks | Same checks as the Email page |
| Undeclared run inputs could reach steps unseen in approvals | Only declared inputs are kept |
| Data folders were created with default permissions | Created private to the owner (mode 0700) |
| Electron windows followed redirects | Redirects are locked to the local address like navigation |

Closed in the final pass (commit 31d67d9), each with a test:

| Finding | Fix | Test |
|---|---|---|
| A damaged `settings.json` was replaced by defaults, silently clearing the do-not-email list and limits | The file is set aside as `.damaged`; the Settings page shows a red alert and sending email is refused until you press "I have checked my settings". Sealed secrets that cannot be unlocked are kept. | `strict` |
| Approval of an inbox email with an attachment covered the file's name, not its bytes | The file's hash is stored at approval; sending is refused (409) if the file now differs | `e2e` |
| Electron fuses not set | RunAsNode, NODE_OPTIONS, inspect flags off, only-load-from-asar on; CI reads the fuses back from every built app | CI "Check Electron fuses" |
| Page policy allowed inline scripts | Nonce-based policy with `strict-dynamic`; no inline-script allowance in production; no policy violations on 8 pages | `a11y` |
| A manual run of the release workflow from a branch could publish | The publish job only runs on `main`; CI workflow has read-only rights and no release commands | `workflows` |

### Closed in the third pass (0.9.0, after the second review)

| Finding | Fix | Test |
|---|---|---|
| Restore accepted archives that expand to about 500 MB | Limits: 200 MB uploaded, 300 MB unpacked (unpacking itself is capped, so a bomb never fills memory), at most 5000 entries, 250 MB per entry, unpacked/packed ratio cap of 100 once the output is over 32 MB, duplicate and capital-only-different names refused, Windows device names, trailing dots and `:*?"<>\|` in names refused | `backup` (bomb, ratio, too many files, duplicates, odd names, lying entry size) |
| Database and file-system errors could show local paths | `src/lib/safe-text.ts`: every API error (`jsonError`, `messageOf`), MCP error replies and stored run errors pass through it. Paths (POSIX, Windows, UNC, `file:` and the home, data and temp folders) are replaced and SQLite/OS error codes become plain sentences. The full original goes only to the local error log (secrets already redacted there). | `safe-text` |
| A page the runner opens could reach other things on this computer or network (Dohoro itself, a router, a company intranet, cloud metadata) | Every automation browser connects only through a small password-protected filtering proxy on 127.0.0.1 (`src/lib/netguard.ts`). It allows only public addresses, except the exact scheme, host and port of a site the workflow allows (or the address you typed to teach or sign in). It resolves the name itself and connects to that exact address, so a name that answers "public" and then "private" cannot trick it. It sees redirects, frames, WebSockets and HTTPS tunnels (which stay encrypted end to end). A second request check inside the browser (`src/lib/netpolicy.ts`) covers addresses written oddly (decimal, hex, octal, short forms, IPv4-mapped IPv6, NAT64, 6to4, Teredo), `localhost` and its subdomains, `.local`, `.internal`, `.lan`, names without a dot, `ftp:` and `file:`. Service workers are blocked. | `netpolicy` (62), `netguard` (4), `netfence` (real Chromium: images, fetch, redirects, frames, WebSockets, odd spellings; plus a control run showing an unprotected browser does reach the service) |

Independent re-review of the filter (fourth pass) found and fixed: an allowed website name could be rebound to this computer or a metadata address; the tunnel port was range-checked only after the lookup. Both have tests in `netguard`. Reviewed and found sound: the browser's implicit loopback bypass is disabled (`<-loopback>`), the filter resolves and connects to one address so a name cannot change between check and use, one private answer among several refuses the name, tunnels are never decrypted, the proxy password is random per browser and compared in constant time, and hop-by-hop headers are not forwarded.

Found by that testing: browser-side request hooks do not see redirect hops (a page on an allowed site could redirect the browser to a private address). That is why the policy is enforced in the proxy and not only in the browser.

### Still open, with reasons

- The runner's network policy trusts the sites a workflow allows. An imported workflow that lists a private address as allowed can reach it after you review and approve it; the review screen shows the allowed sites.
- Company web proxies: Dohoro's filter chains to a proxy named in `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY` (plain `http://` proxies only; tested against a stand-in proxy, never a real corporate one). Windows or macOS system proxy settings, PAC/WPAD files, `https://` and SOCKS proxies are not read, so on such networks sites may not load. Through a company proxy the proxy makes the final connection: Dohoro still refuses private names and any name it can resolve to a private address, but cannot check the final address of a name only the proxy can resolve.
- A website name you allowed is trusted to resolve to your intranet (needed for company sites). It is refused if it resolves to this computer or a metadata address, but an allowed name that rebinds to another private-network address on the allowed port would be reached.
- Reading a page's content is still allowed for sites you allowed, by design. A page you allowed can see what you type into it.
- A page can still reach public internet addresses (analytics, ads, any public site); only private and local destinations are blocked.
- The first review's open items above still apply.

## Fixed after the review: other accounts on the same computer

Run from source (not the desktop app), the server took a write with no token if the request carried a
matching `Origin` header, which any program can forge, and served every read, including a backup download.
Another account on the computer could read and change the data and send email. Confirmed on a running
server, then fixed: see the first row of the table and the tests in `tests/strict.test.ts`. The automation
browser also held the full token in the desktop app; it now holds a key that opens only the sample portal.

Remaining limits: browsers share cookies between ports on 127.0.0.1, so a hostile program that gets you to
open its own local page could receive the session cookie; another program could take the port before Dohoro
starts when run from source; and anything running as you can read the key file.

## Release-verification pass (2026-12-26)

Found by trying to break restore, erase, send and startup. Each was reproduced or read in the code, then fixed.

| Finding | Effect | Fix | Test |
|---|---|---|---|
| Restore accepted a database from a newer version, without a migration table, or missing a table | The app could fail to open after restarting | The database is opened and migrated on a copy before the restore is accepted | `backup` |
| A restore interrupted while being applied lost uploaded files | Data loss | Files are copied, so the restore can run again | `backup` |
| "Erase my data" left database copies (`backup-*.db`) behind and removed the access-token file | Erased data stayed on disk | Copies are removed; the key file is kept | `schedule` |
| Two restore uploads at once broke each other | A good backup was refused | Each upload is checked in its own folder | `backup` |
| A second press of Send on an inbox email cancelled the first | Nothing was sent | The second request is refused | `email` |
| Closing the desktop app while it was starting left it running | A hidden process stayed | Startup stops when the app is quitting | packaged journey |
| Long list runs kept growing browser memory | Slowdown on large lists | A fresh browser every 50 rows | measured, see `ACCEPTANCE.md` |

Found by CI on 2026-12-26, after the first push of this pass:

- **Restoring a backup failed on Windows** ("not allowed to use a file or folder"). The checked upload was renamed as a
  folder while its database could still be held open. It is now copied into place. Restore tests had only ever run on
  Linux; CI now also runs them, with erase, restart and recovery, on Windows and macOS.
- While fixing it: a crafted backup whose database asks for a write-ahead log could have had its approval-removal
  written beside the file that is kept. The journal mode is now forced back before any change (`backup`).

Also tried: garbage bodies and ids on every API route (no server errors, `fuzz`); killing the server mid-run
(`recovery`).

**Signing out:** there is no sign-out button. A signed-in browser lasts 90 days. Run from source, deleting the
`access-token` file and restarting signs out every browser and script (`recovery`). Agent keys are removed in Settings.

## Dependencies

- `npm audit` (everything, 847 lock entries, 80 of them shipped) and `npm audit --omit=dev`: 0 known vulnerabilities on 2026-12-26.
- The 16 earlier findings were all in development and build tools. `mailparser` was updated; `tar`,
  `minimatch`, `semver` and one copy of `esbuild` are held at fixed versions with `overrides` in
  `package.json`. Each was removed once on 2026-12-25 and each removal brought a vulnerability back, so all four stay.
  Remove one once the tool that needs it asks for a fixed version itself.
- Platform-specific packages in the lock file: 107, the same set as on `main`. Newer major versions (TypeScript 7,
  ESLint 10, nodemailer 11) and newer minor versions of Next, React and Playwright were not taken in this pass.
- Licenses of shipped dependencies: MIT, Apache-2.0, ISC, BSD, 0BSD, MIT-0, plus `caniuse-lite` (CC-BY-4.0, build
  data). The `sharp` image libraries (LGPL-3.0-or-later) are installed for building but removed from the desktop
  package by `scripts/prepare-desktop.mjs`. **An earlier version of this page said they were already excluded; they
  were not** (about 45 MB was shipped by the build before this fix). Checked on 2026-12-26 by listing the unpacked
  Linux app; the Windows and macOS packages were not listed by hand.
- A software bill of materials and checksums are published with each release.

## Third pass, 2026-12-26

A separate read-only reviewer was given the code and asked to break it. It reported five problems; all were confirmed, fixed and given tests. It found no way in without a key, no path traversal and no way for an agent key to gain rights. It did not read every file, and barely read the tests.

| Finding | Fix | Test |
|---|---|---|
| A crafted backup could keep a forged "approved" email or item | Every approval in a restored database is reset, except changes already sent, which stay as history | `backup` |
| A sign-in unpack cut off part-way could later replace the good encrypted copy with a partial one | A partial folder is discarded; the browser does not start if the encrypted copy cannot be opened | `strict` |
| Exported workflows carried the query and fragment of addresses, which can hold tokens or personal data | Removed on export | `unit` |
| The extension and server missed card codes, PINs and one-time codes | One shared rule in both; the server masks them again | `unit` |
| Deleted or discarded text stayed readable in the database file | The database is rebuilt (`VACUUM`) after deletions. It runs best-effort: a failure is logged, and the disk itself may still hold old blocks | `deletion` |

| A safety or restored database could be damaged by a journal left after a crash | Side files are copied with the safety copy and removed before the swap | `robustness` |
| An email approved before a crash, cancel or delete stayed ready to send | The pending send is removed | `lifecycle` |
| Sign-ins were set aside for good if the key was missing for one start, and stayed unencrypted if you quit with the browser open | The encrypted copy is left alone; quitting closes the browser and encrypts first | `robustness`, `runner`, packaged check |
| Two requests at once could both open the sign-in profile | The profile is claimed before the first wait | `runner` |
| Every push to `main` published installers and replaced published ones | Draft releases only; a published release is never changed | the script, against a stand-in for `gh`, in `robustness`; never run on `main` |

| A restored backup kept its own table definitions, so a planted default or index changed later behaviour | Rows are copied into tables this version builds | `backup` |
| Unreadable values in a restored database broke whole pages | Refused at restore | `backup` |
| A draft could be edited or rejected while its email was going out; an action could be rejected after it ran | Both refused | `lifecycle` |
| Saving a long list made every other database write fail as "locked" | Saved as one atomic batch | `lifecycle` |

Also fixed: deleting a run left its downloaded files, and deleting a workflow left its teaching recording (`deletion`); a damaged database gave only a failed start, now a message naming the file, which is not touched (`recovery`); restore checks left a database copy locked on Windows, now closed deterministically, and no restore test is skipped there.

Kept until "Erase my data": recordings that were never compiled, and messages in the sample mailbox.

## Review of the remaining limitations, 2026-12-29

| Limitation | Actual risk | Possible fix, and why it was not made |
|---|---|---|
| Backups are not encrypted | Anyone who gets the file reads workflows, run rows, emails and uploaded files | An optional passphrase (scrypt and AES-256-GCM) would encrypt and also detect changes. It is a new feature with a new screen and a lost passphrase loses the backup: **your decision** |
| Backups are not signed | A changed backup that passes the checks is restored: rows, recipients or text can differ. Nothing in it arrives approved, so each send needs a new approval, and you must read it | A key tied to this computer would stop restoring on a new one. The passphrase option above covers this |
| Database not encrypted | Another person or program with access to your files reads it | libSQL can encrypt, but existing data must be converted, restore checks rewritten, and a lost key loses everything. Use BitLocker, FileVault or LUKS. **Your decision** |
| Sign-ins while the browser is open, and on computers without a key store | The profile folder is on disk. On Linux the cookies are obfuscated with a fixed, public key (checked: a test cookie was decrypted with it), because Playwright starts browsers with `--password-store=basic`. It also passes `--use-mock-keychain` for macOS, so the same is expected there (not tested). Windows was not tested | Removing those options would make existing sign-ins unreadable and could raise keychain prompts. Not changed without real-machine tests |
| Logs | Secrets are removed by pattern, which cannot catch every form. Agent keys have no pattern of their own; no code path that logs one was found | None made |

Fixed in this review, each with a test that failed before the change:

| Finding | Fix | Test |
|---|---|---|
| The automation browser's processes inherited the key that unlocks saved passwords, and the access token, in their environment. Reading it needs access to those processes, but no browser needs either | Dohoro's own settings are no longer passed to the browser | `netfence` (reads the processes' environment; Linux) |
| `package.json` set `mac.identity` to null, so a Mac build could never be signed, whatever certificate was stored | The setting is applied only to unsigned builds | `robustness` (both workflows' build commands against a stand-in) |

| `mac.identity: null` also left Apple chip builds with a broken signature (`codesign`: "code has no resources but signature indicates they must be present"). macOS is expected to call such a download damaged (not tried on a real Mac) | Unsigned builds are signed ad hoc | CI `codesign --verify --deep --strict` |

### Quitting on Windows did not always encrypt sign-ins

**Root cause: on Windows the key was lost when the app was force-closed soon after its first launch.** Electron
locks our key with a key of its own, which it keeps in `Local State` and writes to disk some seconds after making
it. Ended by force before that (Task Manager, a power cut, an installer), the next start makes a new one and
`vault.key` can never be read again. From then on the app reported no secure password store, and left saved
passwords and sign-ins unencrypted, with nothing in the log. It was not a fault in quitting.

- The first launch in the packaged check is ended by force, so whether the key survived depended on how long the
  run before it took.
- Reproduced on a Windows runner: 0 of 8 first launches kept the key, including one ended 6 s after it was ready.
  With the fix (the key is not saved or used until Electron's is on disk): 8 of 8.
- A failing CI run on `b7020d4` showed the same missing encrypted copy, with the app reporting no password store.
- The first run that failed (`97084e1`) did not record that report. That it had the same cause is an inference
  from the identical symptom and steps.
- **Confirmed in the published 0.8.6** (2026-12-31): its released installer, on a Windows runner, lost the key after a
  forced close just after the first launch and then reported no secure password store.

A computer where this already happened stays unprotected until `vault.key` is removed (`TROUBLESHOOTING.md`).
The first launch on Windows can now take about ten seconds longer. If Electron's key is still not on disk after
30 s, that session runs unprotected and the next start tries again.

While looking for it, repeating the quit found two other faults on real Windows runners, and tests with real file
locks found more:

| Finding | Fix | Evidence |
|---|---|---|
| Removing the plain folder failed with `EPERM` after encrypting, leaving part of it on disk (1 quit of 640 on the old logic) | Removal is retried for longer, and tried again while quitting | Quit loop; `quit` |
| A file held by another program was left out of the encrypted copy, and the plain folder was then deleted: **that data was lost** | Reads are retried; if a file still cannot be read, nothing is written or deleted | `quit` (Windows file lock) |
| A briefly held encrypted copy made saving it fail | Writing and renaming are retried | `quit` |
| A partly removed plain folder could keep its "unlocked" mark and later replace the good copy (found by reading the code) | The mark is removed first | `quit` |
| If closing the browser failed, nothing encrypted the sign-ins | Quitting checks and encrypts itself | `quit` |
| A browser slow to release its files used up the 15 s wait, and the 20 s shutdown limit cut off the second attempt (1 quit of 320, after the fixes above) | The limit is 45 s, and a slow release is logged | Quit loop; `quit` |

After the last change the loop passed 320 Windows rounds (240 quits and 80 forced ends followed by a restart).
Failures this rare can be absent from 320 rounds by chance, so this does not show they are gone.

Still possible: a browser that keeps its files for longer than both waits (about 30 s) leaves sign-ins unencrypted
until the next start. The log then says "did not release its files in time".

The public 0.8.6 Apple chip download was inspected too: its app has no sealed signature (`Contents/_CodeSignature` is
missing), as the failing build did.

Request checks were read again (loopback Host, same-origin writes, token or session on every route except health, agent keys limited to `/api/mcp` and to their own runs). No new way past them was found. This was not a penetration test.

## Key persistence and upgrade from 0.8.6 (2026-12-31)

Everything here ran on GitHub Windows runners. No real computer was used.

| Check | Result |
|---|---|
| Released 0.8.6, then this build over it: same `vault.key`, saved AI key, sign-in cookie, workflow and stop list | all usable |
| 0.8.6 with a lost key, then upgraded | stays unprotected and says why; nothing is replaced; renaming `vault.key` restores protection, and the old locked values are gone |
| Electron's key removed after data was locked | browser refused, locked values left unchanged; putting the key back opens everything |
| First launch ended by force at 8 different moments | 8 of 8 kept the key |

Also changed: a key that cannot be read is never replaced; `vault.key` and the sealed sign-ins are flushed to disk; a
plain sign-in folder is removed only after its sealed copy has been opened successfully.

## Open items

- 2026-12-31: `ws` 8.23.2 (used by the database library) was flagged high; the lock file now has 8.23.4 and
  `npm audit --omit=dev` reports nothing. Two development-only notices remain (`tar` low, `minimatch` moderate).

- **Linux desktop sandbox.** The AppImage launcher made by electron-builder starts Dohoro with `--no-sandbox` when the
  system does not allow unprivileged user namespaces (the default on Ubuntu 23.10 and later), and its desktop entry
  always passes that flag. On those systems Electron's renderer sandbox is off. The window only loads Dohoro's own
  local pages and navigation is locked, which limits the exposure. Read from the built AppImage; not observed on a
  user's computer. 0.8.6 is built by the same tool; its launcher was not inspected. Changing it could stop the app
  from starting there, so it is left for the owner to decide.
- Download size cap is applied after the browser has saved the file.
- The "stays on allowed sites" check stops steps; it does not block the network requests a page makes meanwhile.
- Requests are rate-limited per route, but there is no lockout after repeated wrong tokens.
- Database and backups are unencrypted (see above). Whether to add database encryption is a product decision.
- No external penetration test; no bug bounty.
- Sign-in data is plain on disk while the browser is open.
- Request bodies up to 201 MB are accepted (so that large backups can be restored), and a large backup needs
  several times its size in memory.
- A deliberately altered backup can still be restored if its database passes SQLite's checks and its values are
  readable. Backups are not signed, so restore only files you made yourself.

## Reporting a problem

See `SECURITY.md`. Private vulnerability reporting is off until the owner enables it.
