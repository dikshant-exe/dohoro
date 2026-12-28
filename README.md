# Dohoro

Do a browser task once while Dohoro watches. Then repeat it for a whole list.
It runs on your own computer.

**[Website](https://dikshant-exe.github.io/dohoro/)** · **[Download](https://github.com/dikshant-exe/dohoro/releases/latest)**

![Batch run](docs/screenshots/batch-run.png)

The picture shows version 0.9.0, which is not released yet. The current download is 0.8.6.

## Download

Get the app from the **[Releases page](https://github.com/dikshant-exe/dohoro/releases/latest)**. You also need Google Chrome or Microsoft Edge.

| Computer | File |
| --- | --- |
| Windows | `Dohoro-Setup-….exe` |
| Mac with Apple chip | `…-mac-arm64.dmg` |
| Intel Mac | `…-mac-x64.dmg` |
| Linux | `….AppImage` |

The app is not code-signed, so you will see a warning the first time.
Windows: **More info → Run anyway**. Mac: **System Settings → Privacy & Security → Open Anyway**.

## What you can do

**Repeat a website task**

1. **Teach a task** → under "record a real website", enter the address.
   If it needs a login, press **Sign in first**. You type your password into the browser window, never into Dohoro.
2. Do the task once, then press Stop and Compile.
3. Check the steps.
4. Run it once, or on a CSV file.
5. Before anything is saved, sent, paid or deleted, it waits for you in **To review**.

**Keep things tidy**

- **History** shows every run. Search, filter, open or delete.
- Rename, copy, share or delete workflows. Download a CSV template for any workflow.
- **Settings** can sign you out of every website.
- While Dohoro is open in the background, a notification can tell you something new is waiting for approval.

**Send email to a list**

1. **Settings** → add your email account. Gmail and Yahoo need an *app password*. Outlook.com, Hotmail and Live addresses do **not** work (Microsoft requires OAuth, which Dohoro does not have).
2. **Email** → load a CSV, write one message with `{Column}` placeholders, attach files if you like.
3. Check the drafts, approve, send. Up to 100 at a time. You can stop partway and download the results.

**AI help (optional)** — add your own OpenAI-compatible service or a local one in Settings.
It can draft an email or explain a workflow. It only sees names and your one-line request, not your list.

**Just trying it?** Use the **Sample portal** in the sidebar. Everything in it is fake. See [docs/DEMO.md](docs/DEMO.md).

## What is proven

| Working on your computer | Tested against a live service | Planned |
| --- | --- | --- |
| Teaching, compiling, single and CSV runs, review, repair, import and export, MCP, repeat, erase | Nothing yet. Email was tested with a local test server, AI with a stand-in, websites with a small local test site | Real mail and AI providers, public websites, keychain encryption, signed installers |

Two example packages you can import are in [`examples/`](examples).

## Limits

- Websites differ. Frames from other sites are never touched, pop-up windows are closed, captchas and two-step
  codes are not solved, and drag and drop must be added by hand. Test each workflow on one record before running a list.
- Some sites forbid automation in their terms. Check before you use it on them.
- If a connection drops while sending, the email is marked **uncertain** and is never resent on its own.
- Email was tested against a local test server, and AI against a stand-in, not against live providers.
- Your email password and AI key are encrypted with your operating system's secure store in the desktop app.
  If your computer has none (some Linux setups) or you run from the code, they are not encrypted, and Settings says so.
  Website sign-ins are encrypted the same way while the Dohoro browser is closed. While it is open, or after a crash until the next start, they are ordinary browser files. Without a secure store they are never encrypted.
- Downloads by a workflow are capped (50 MB, `DONEONCE_MAX_DOWNLOAD_MB`) and program files such as .exe, .msi and .sh are never saved.

Details: [docs/CAPABILITIES.md](docs/CAPABILITIES.md). Honest status of every requirement: [docs/MASTER_REQUIREMENTS_AUDIT.md](docs/MASTER_REQUIREMENTS_AUDIT.md). Problems: [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md). Steps only the owner can do: [docs/LAUNCH_CHECKLIST.md](docs/LAUNCH_CHECKLIST.md).

## Your data

Everything stays on your computer. The database and backups are **not encrypted**. Deleting a run or workflow removes its downloaded files too; **Settings → Erase my data** removes everything else. What to do if the app cannot open its database: [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Run from the code

Needs Node.js 22.13 or newer.

```bash
npm install
npm run setup       # downloads a browser for running workflows
npm run desktop     # the desktop app
# or, in your browser:
npm run build && npm start     # http://127.0.0.1:3000
```

In the browser, Dohoro asks for an access key, so other accounts on your computer cannot use it.
The terminal prints a sign-in link when it starts. You can also paste the key from the file
`data/access-token` (or `access-token` in your `DONEONCE_DATA` folder). The browser stays signed in
for 90 days. The desktop app signs itself in.

## Tests

```bash
npm run test:all
```

It starts its own servers on port 3100 with empty data. Nothing is sent outside your computer.

Every push to `main` runs the tests, builds the installers and saves them as a draft release, which is public only once someone publishes it.
Raise `version` in `package.json` to publish a new release instead of replacing the last one.

## MCP

`POST /api/mcp` with `Authorization: Bearer <token>`.
In the desktop app the address is `http://127.0.0.1:47821`, and **Help → Copy access token** gives the token.
From code, use the key in `data/access-token`, or set `DONEONCE_TOKEN` yourself.
Tools: `list_workflows`, `describe_workflow`, `prepare_run`, `get_run_status`, `get_run_outputs`, `cancel_run`.
Preparing a run never starts it.

## Chrome extension

Optional, for recording the sample portal in your own Chrome when running from code:
`chrome://extensions` → Developer mode → **Load unpacked** → `extension/`.

## Verify a download

Each release lists a `SHA256SUMS.txt` and a software bill of materials (`dohoro-sbom.cdx.json`, CycloneDX) next to the installers. To check a file, run `sha256sum <file>` (Linux), `shasum -a 256 <file>` (macOS) or `Get-FileHash <file>` (Windows) and compare it with the line in `SHA256SUMS.txt`. The installers are **not code-signed**, so Windows and macOS will warn you the first time you open them.

## Terms, privacy and licence

Free to use, with no warranty. [Terms](LICENSE) · [Privacy](docs/privacy.html) · [Third-party notices](public/third-party-notices.txt). Only automate websites you are allowed to, and email only people who expect to hear from you.

## Project

[Security policy](SECURITY.md) · [Changes](CHANGELOG.md) · [Checks still to do by hand](docs/EXTERNAL_VERIFICATION.md) · [Contributing](CONTRIBUTING.md)
