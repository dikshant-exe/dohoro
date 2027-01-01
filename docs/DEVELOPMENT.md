# Development and testing

**Requirements:** Node 22.13 or newer, npm. `npm ci`, then `npx playwright install chromium` once.

**Run from code:** `npm run dev` (web), `npm run build && npm start` (production web). The desktop app is `electron/main.cjs` packaged by electron-builder (see `package.json` scripts and `.github/workflows/release.yml`).

**Folders:** `src/app` pages and API routes, `src/lib` logic (workflow schema, compiler, runtime interpreter, runner, store, vault, backup, MCP), `src/db` schema and migrations in `drizzle/`, `electron` desktop shell, `extension` optional Chrome recorder, `tests`, `docs`.

**Environment variables (all optional):** `DONEONCE_DATA` data folder, `DONEONCE_DB` database file, `DONEONCE_PORT`, `DONEONCE_TOKEN` (access token; without it one is made in `access-token` in the data folder), `DONEONCE_TEST_BROWSER` and `DONEONCE_TEST_FILES` (tests only), `DONEONCE_STRICT` (desktop-style access rules), `DONEONCE_BROWSER` (`chrome`, `msedge` or `chromium`), `DONEONCE_HEADLESS`, `DONEONCE_KEY` (vault key; the desktop app supplies one from the OS secure store), `DONEONCE_MAX_DOWNLOAD_MB`. The `DONEONCE_` prefix is kept from the old name so existing setups keep working.

**Tests**

- `npm test`: type check, lint, unit, security (strict mode) and backup tests.
- `npm run test:all`: everything, in groups, each against a fresh server: unit, strict, backup, mcp, import/export, email (local test mail server only), errors, hostile inputs, downloads, browser engine (local test sites), accessibility scan (axe-core), UI, schedule, end-to-end. Takes about nine minutes. Kill stray `next-server` processes first.
- No test sends real email, uses real accounts, or needs a secret.

**Adding a migration:** change `src/db/schema.ts`, run `npx drizzle-kit generate`, and extend `tests/backup.test.ts` if old data must still open.

**Releases:** a push to `main` runs the tests, builds Windows, macOS (Apple Silicon and Intel) and Linux installers, and saves them in a **draft** GitHub release named after `package.json` `version`. Check the files, then press "Publish release" on the Releases page. A published release is never overwritten: raise the version to release again.
