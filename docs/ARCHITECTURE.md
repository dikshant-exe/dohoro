# Architecture

```
in-app recorders ┐
                 ├─ typed events ─> compiler ─> workflow spec ─> runner ─> Chromium
Chrome extension ┘   (sanitised)                 (versioned)       │
                                                      SQLite <─────┴─> review inbox
```

| Part | Where |
| --- | --- |
| Event contract and redaction | `src/lib/recorder/events.ts` |
| Compiler (deterministic) | `src/lib/compile.ts` |
| Workflow schema | `src/lib/workflow/schema.ts` |
| Action interpreter (allowlist) | `src/lib/runtime/interpreter.ts` |
| Run state machine | `src/lib/runtime/runner.ts` |
| Storage | `src/db/`, migrations in `drizzle/` |
| Request gate | `src/proxy.ts` |

## Decisions

- **One Next.js process** serves the UI, the API, the sample portal and the runner.
- **Desktop app.** Electron starts the same server on `127.0.0.1:47821` and shows it in a window.
  Data lives in the operating system's app-data folder.
- **Real websites** are recorded and run in one saved browser profile (your installed Chrome or
  Edge), so a sign-in carries over. The sample portal uses a clean browser.
- **Approval on real websites.** A step that looks like save, send, pay or delete stops until you
  approve it with the exact values shown.
- **Email** is a separate outbox. Approval covers address, text and file contents. A send that
  might have happened is marked uncertain and never retried alone.
- **AI** receives names only and returns schema-checked text. Nothing it returns is run.
- **SQLite** through libSQL. Tables are created by migrations at server start.
- **Record links follow the data.** If a clicked link contained an email or file
  identifier you later entered, the step looks for the link matching each row's value.
  It refuses to guess when several match. The inference is shown for review.
- **Resume replays reads only.** A resumed run starts in a blank browser, so completed
  navigate, click, fill and select steps are replayed. Writes are never replayed.
  Do not use a click that changes data as a `read` step.
- **Uncertain writes are reconciled.** If a draft may have been created, Dohoro looks
  for it first and asks you to review it.
- **Approval** binds to a hash of recipient, subject, body and attachments, per workflow
  run. The workflow mapping review binds to one workflow version.

## Security model

The server listens on `127.0.0.1` and rejects other Host names. Browser writes must come
from the app's own origin. Every request except `/api/health` also needs a secret, because other
accounts on the computer can reach the port and can send any header: the access token (`Authorization:
Bearer`), a signed-in browser's cookie, or, for the sample portal only, the automation browser's own key.
The token is `DONEONCE_TOKEN` or the owner-only file `access-token` (`src/lib/access.ts`). The extension proves
pairing with a per-session code. Any program already running as you on this computer can
read the database, the settings file and the browser profile; Dohoro does not defend against that.
