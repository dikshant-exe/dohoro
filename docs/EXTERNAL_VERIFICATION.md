# External verification: what only you can check

Everything the code can prove by itself has been tested, in `npm run test:all` and in CI on Windows, both kinds of Mac, and Linux (see `V1_RELEASE_VERIFICATION.md`). This page lists the checks that **need a person**: your own computers, your accounts, your decision, or your money. Nothing below has been done yet.

**Ground rules**
- Never paste a password, app password, API key or certificate into a chat, an issue or a pull request. Type them only into Dohoro's Settings page on your own computer.
- Use throwaway accounts where you can. Send test emails only to yourself.
- Do not use real customer data. Use the sample data or a made-up list.
- For each check, write down **pass** or what you saw (a screenshot with no secrets in it is perfect) and send that back.
- The installers from CI are **unsigned**. Windows and macOS will warn you. That is expected until check G is done.

## What is already automated, so you do not need to check it
- In CI, the recording, list-run, approval and repair journeys in **real Google Chrome** (Linux, Windows, Intel Mac) and **real Microsoft Edge** (Windows). This replaces most of check F.
- In CI, each packaged app refuses a request that is not signed in.
- Upgrading 0.8.6 data to 0.9.0: done once by hand, run from source (see `ACCEPTANCE.md`). Not in CI, and not with installed apps.
- Tests, type check, lint, security audit of the shipped dependencies, and the full browser test suite, on every push.
- Building the installer on all four platforms, starting the packaged app twice and checking saved data survives, reading the Electron security settings back from the built app, and checking checksums and the software bill of materials.
- Mail sending against a **local test mail server only**, AI against a **stand-in server only**, and the agent interface (MCP) against **the official MCP SDK client and scripted calls**. These prove the code paths, not that your real provider works. That is what checks B, C and E are for.
- The network filter against local test servers and a real Chromium (see "Network filter" below).

## A. Install and start (15 minutes per computer)
Install Google Chrome or Microsoft Edge first.

1. Get the installers: on GitHub open the **Actions** tab, open the latest green run of pull request 8, scroll to **Artifacts**, download the one for your computer. (Artifacts expire after 7 days. If they are gone, press "Re-run all jobs" on that run.)
2. Checksums and the software bill of materials are generated and verified inside CI (the "integrity" job) and are only published with a real release. They are not part of these downloads, so there is nothing to compare yet. After the real release, compare each installer with `SHA256SUMS.txt` (Windows PowerShell: `Get-FileHash <file> -Algorithm SHA256`; Mac or Linux: `shasum -a 256 <file>`).
3. Install, using the part below for your computer. Accept the first-run agreement.
4. Follow `DEMO.md` (Teach a task, then Run on the sample portal). Every row should end as waiting for review, done, or blocked with a reason.
5. Start a list run and press **Cancel** while it is running. No row should stay "pending" or "running".
6. Settings, **Download a backup**. Then quit completely and open again: your workflow and history should still be there.
7. **Help, Open data folder** shows where your data lives. Uninstalling leaves that folder behind on purpose; use Settings, Erase my data first if you want it gone.

### Windows
- Run `Dohoro-Setup-<version>.exe` (or `Dohoro-Portable-<version>.exe`, which needs no install).
- SmartScreen: **More info, Run anyway**.
- Check the file: `Get-FileHash .\Dohoro-Setup-<version>.exe -Algorithm SHA256`
- Uninstall: Settings, Apps, Installed apps, Dohoro.

### macOS, Apple chip
- Apple menu, About This Mac shows "Apple M…". Use `Dohoro-<version>-mac-arm64.dmg`.
- Open the file and drag Dohoro to Applications. Open it once, then **System Settings, Privacy & Security, Open Anyway**.
- Check the file: `shasum -a 256 Dohoro-<version>-mac-arm64.dmg`
- Confirm it is native: Activity Monitor shows Kind "Apple" for Dohoro.

### macOS, Intel
- About This Mac shows an Intel processor. Use `Dohoro-<version>-mac-x64.dmg`, then the same steps as above.

### Linux
- `chmod +x Dohoro-<version>-linux-*.AppImage` and run it.
- If it does not start, many distributions need FUSE 2 (`libfuse2`). Note the message you saw.
- Check the file: `sha256sum Dohoro-<version>-linux-*.AppImage`

Checksum files come with a published release only, as said in step 2.

## B. Real email (5 minutes)
1. Settings, Email account: pick your provider, enter your address and an **app password** (not your normal password). Press **Save email account**.
2. Press **Test sign-in**, then **Email myself a test**. Check your inbox.
3. On the Email page make one message to **yourself**, review it, approve it, send. Then make another, approve it, change one word and confirm Dohoro asks for approval again.

## C. Real AI service (3 minutes, optional feature)
1. Settings, AI suggestions: endpoint, model, key. Press **Save AI service**.
2. Open any saved workflow (Workflows) and press **Explain this workflow**. It should answer. Also try a deliberately wrong key: you should see a plain error that does not contain the key.

## D. A real website (15 minutes)
1. Pick a site you are allowed to automate and a throwaway login. Do **not** use a bank or anything with real money.
2. Teach a task: Teach a task, type the site's address in **Website address**, press **Start recording**, sign in and do one small task, then stop and review.
3. Run it once, then run it on a list of 3 made-up rows. Confirm Dohoro stops and asks **before** anything that changes data.
4. If the site lives on a company network (an address like `192.168.x.x`, or a short name with no dot): type exactly that address in **Website address**. Dohoro blocks pages from reaching private addresses unless you typed or allowed that exact one, so other private addresses should stay blocked.

## E. An AI agent client (10 minutes)
Follow `GUIDE_MCP.md`: Settings, Connected agents (MCP), **Create key**, copy it into your agent tool, ask it to list workflows and **prepare** (not run) a task. Confirm the task waits in **To review** for your approval.

## F. Chrome and Edge (5 minutes, optional)
CI covers the sample portal in real Chrome and Edge, with no visible window. If you want to see it on screen, run one workflow on a computer with Chrome and one with only Edge.

## G. Signing (needs money and accounts: your decision)
Buy a Windows code-signing certificate and join the Apple Developer Program, then add the repository secrets listed in `RELEASE_BLOCKERS.md` (items 7 and 8). Never send those to anyone. After that, CI signs the installers by itself. Until then, keep telling users to expect the warning.

## H. Behind a company web proxy (only if you use one)
Dohoro's network filter reads the standard `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` environment variables and sends public traffic on through that proxy. It does **not** read Windows or macOS system proxy settings or automatic-configuration (PAC) files. On such a network, set those variables before starting Dohoro and run check D. If sites do not load, report it with what your IT team says the proxy address and type are (a plain `http://` proxy is supported; `https://` and SOCKS proxies are not).

## I. Legal and the project page
Have a qualified lawyer read `terms.html`, `privacy.html` and `src/lib/legal.ts`. Turn on GitHub Pages (Settings, Pages, branch `main`, folder `/docs`) and add the repository description and topics. The GitHub API refuses these from the build environment.

## J. Release decision
When A to F pass (H if it applies), merge pull request 8. **Merging to `main` builds and publishes the release automatically**, so merge only when you mean it. Close the four dependency pull requests (#1 to #4) afterwards: their changes are already in this branch.

## Network filter: what it does and does not do
- Every page the automation browser opens is reached through a small filter on this computer, protected by a random password so no other program can use it. It refuses private and local addresses (your router, company intranet, Dohoro itself, cloud metadata) unless that exact site is one you typed or allowed.
- It does **not** block pages from reaching public internet sites (ads, analytics), and a site you allowed can see what you type into it.
- A site name you allowed that turns out to point at this computer is refused.
- Through a company proxy, the proxy (not Dohoro) makes the final connection, so Dohoro can check the name but not the final address.
