/** The desktop app: starts the local server on this computer only, and shows it in a window. */
const { app, BrowserWindow, Menu, utilityProcess, shell, dialog, clipboard, safeStorage, session } = require("electron");
const { createHmac, randomBytes } = require("node:crypto");
const { existsSync, readFileSync, writeFileSync, renameSync, createWriteStream, rmSync } = require("node:fs");
const { join } = require("node:path");

const PORT = Number(process.env.DONEONCE_PORT ?? 47821);
const URL_BASE = `http://127.0.0.1:${PORT}`;
const serverDir = app.isPackaged ? join(process.resourcesPath, "server") : join(__dirname, "..", "build", "server");

let server;
let win;
let ready = false; // the server has answered, so it can be asked to shut down

// The app used to be called DoneOnce. Keep using that folder if it has your data.
const oldData = join(app.getPath("appData"), "DoneOnce");
if (existsSync(oldData) && !existsSync(join(app.getPath("appData"), "Dohoro", "data"))) app.setPath("userData", oldData);

/** Lets your own scripts and MCP clients talk to the app. Made once, kept private. */
function token() {
  const file = join(app.getPath("userData"), "token.txt");
  if (!existsSync(file)) writeFileSync(file, randomBytes(24).toString("hex"), { mode: 0o600 });
  return readFileSync(file, "utf8").trim();
}

/**
 * On Windows, what safeStorage locks can only be read again with a key of Electron's own, which it keeps
 * in "Local State" and writes to disk some seconds after first making it. Ended by force before then
 * (Task Manager, a power cut, an installer), the next start makes a new one and ours is lost for good.
 * So ours is not saved, or used, until that one is on disk. Only the very first launch has to wait.
 */
async function electronKeyOnDisk() {
  if (process.platform !== "win32") return true;
  const file = join(app.getPath("userData"), "Local State");
  for (let i = 0; i < 150 && !app.isQuitting; i++) {
    try {
      if (JSON.parse(readFileSync(file, "utf8")).os_crypt?.encrypted_key) return true;
    } catch {
      // not written yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

const keyFile = () => join(app.getPath("userData"), "vault.key");

/**
 * The key that locks saved passwords. It is random, and it is stored only after the
 * operating system's own secure store has locked it (Windows, macOS Keychain,
 * Linux Secret Service). Returns null when that store is not really available.
 */
async function vaultKey() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    // On Linux without a keyring Electron falls back to a fixed built-in password. That is not protection.
    if (process.platform === "linux" && ["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend())) return null;
    const file = keyFile();
    // A key that is there but cannot be read is never replaced: what it locked would be lost for certain.
    if (existsSync(file)) return safeStorage.decryptString(readFileSync(file));
    const key = randomBytes(32).toString("base64");
    const locked = safeStorage.encryptString(key);
    if (!(await electronKeyOnDisk())) return null; // tried again at the next start
    // Written beside and then renamed, so ending the app here never leaves half a key.
    writeFileSync(`${file}.tmp`, locked, { mode: 0o600, flush: true });
    renameSync(`${file}.tmp`, file);
    return key;
  } catch {
    return null; // for example the keychain was locked or reset: say so, do not pretend
  }
}

/** Written by the server when it cannot open its data, so the person is told why. */
const startupNote = () => join(app.getPath("userData"), "data", "startup-error.txt");

async function startServer() {
  rmSync(startupNote(), { force: true });
  const key = await vaultKey();
  if (app.isQuitting) return;
  const log = createWriteStream(join(app.getPath("userData"), "server.log"));
  server = utilityProcess.fork(join(serverDir, "server.js"), [], {
    cwd: serverDir,
    stdio: "pipe",
    env: {
      ...process.env,
      NODE_ENV: "production",
      HOSTNAME: "127.0.0.1",
      PORT: String(PORT),
      DONEONCE_DATA: join(app.getPath("userData"), "data"),
      DONEONCE_TOKEN: token(),
      DONEONCE_STRICT: "1",
      // "unreadable": a key was saved and cannot be read now. Settings then says how to recover.
      ...(key ? { DONEONCE_KEY: key } : { DONEONCE_KEY_STATE: existsSync(keyFile()) ? "unreadable" : "unavailable" }),
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  server.stdout.pipe(log);
  server.stderr.pipe(log);
  server.on("exit", (code) => {
    if (app.isQuitting) return;
    dialog.showErrorBox("Dohoro stopped", `The local server closed (code ${code}). Is Dohoro already running? Details are in server.log in ${app.getPath("userData")}.`);
    app.quit();
  });
}

async function waitForServer() {
  for (let i = 0; i < 150; i++) {
    if (app.isQuitting) return;
    if (existsSync(startupNote())) throw new Error(readFileSync(startupNote(), "utf8"));
    try {
      // Another program could be sitting on our port. Only a server that knows the token gets it.
      const challenge = randomBytes(16).toString("hex");
      const res = await fetch(`${URL_BASE}/api/health?challenge=${challenge}`, { signal: AbortSignal.timeout(2000) });
      if (res.ok && (await res.json()).proof === createHmac("sha256", token()).update(challenge).digest("hex")) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("The local server did not start.");
}

const isOurs = (url) => url === URL_BASE || url.startsWith(`${URL_BASE}/`);

function lockDown(contents) {
  contents.on("will-attach-webview", (event) => event.preventDefault());
  // Only our own pages open inside the app; other links go to your normal browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (!isOurs(url)) event.preventDefault();
  });
  // A redirect must not carry the window somewhere else either.
  contents.on("will-redirect", (event, url) => {
    if (!isOurs(url)) event.preventDefault();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("web-contents-created", (_e, contents) => lockDown(contents));
  // Pages get no camera, microphone, location or anything else. Only copying and approval notifications are allowed.
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === "clipboard-sanitized-write" || permission === "notifications"));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === "clipboard-sanitized-write" || permission === "notifications");
  });
  let reopen = false;
  app.on("second-instance", () => {
    // Opened again while still closing: start afresh once this one has finished.
    if (app.isQuitting) return void (reopen = true);
    if (!win || win.isDestroyed()) return;
    win.restore();
    win.focus();
  });
  app.on("window-all-closed", () => app.quit());
  let stopped = false;
  let asked = false;
  // Long enough for the server to wait twice (15 s each) for a slow browser to let go of its files and
  // then encrypt them. At 20 s a Windows test run cut the second attempt off.
  const SHUTDOWN_LIMIT_MS = 45_000;

  app.on("before-quit", (event) => {
    app.isQuitting = true;
    // Still starting, or already gone: nothing is open that needs closing properly.
    if (stopped || !ready || !server?.pid) return void server?.kill();
    // Let the server close the Dohoro browser and encrypt its sign-ins before it goes.
    event.preventDefault();
    if (asked) return;
    asked = true;
    const done = () => {
      if (stopped) return;
      stopped = true;
      if (reopen) app.relaunch();
      app.quit();
    };
    server.once("exit", done);
    server.postMessage("shutdown");
    setTimeout(() => (server.kill(), done()), SHUTDOWN_LIMIT_MS);
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
        { role: "editMenu" },
        { role: "viewMenu" },
        {
          label: "Help",
          submenu: [
            { label: "Open data folder", click: () => void shell.openPath(app.getPath("userData")) },
            { label: "Copy access token (for MCP and scripts)", click: () => clipboard.writeText(token()) },
          ],
        },
      ]),
    );
    try {
      await startServer();
      await waitForServer();
      ready = true;
      // Closed while still starting: no window to open, and nothing has gone wrong.
      if (app.isQuitting) return;
      win = new BrowserWindow({
        width: 1280,
        height: 860,
        minWidth: 420,
        title: "Dohoro",
        autoHideMenuBar: true,
        // Spelled out, so a future Electron default cannot weaken them. No page gets Node.
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, webSecurity: true, allowRunningInsecureContent: false },
      });
      // Only this window carries the token, and only to our own server.
      win.webContents.session.webRequest.onBeforeSendHeaders({ urls: [`${URL_BASE}/*`] }, (details, callback) => {
        callback({ requestHeaders: { ...details.requestHeaders, Authorization: `Bearer ${token()}` } });
      });
      // Windows logging off or shutting down does not send "before-quit". Close properly if there is time.
      win.on("session-end", () => app.quit());
      await win.loadURL(URL_BASE);
      if (process.env.DONEONCE_SMOKE) {
        // Used by the release build to prove the packaged app really starts.
        const title = await win.webContents.executeJavaScript("document.querySelector('h1')?.textContent");
        console.log(`SMOKE ${title}`);
        // And that another program on this computer is turned away.
        console.log(`SMOKE unsigned ${(await fetch(`${URL_BASE}/api/settings`)).status}`);
        app.quit();
      }
    } catch (err) {
      if (app.isQuitting) return;
      dialog.showErrorBox("Dohoro could not start", String(err?.message ?? err));
      app.quit();
    }
  });
}
