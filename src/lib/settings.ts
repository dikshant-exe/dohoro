import { listAgents } from "@/lib/agents";
import { profileState } from "@/lib/profile-vault";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { LEGAL_VERSION } from "@/lib/legal";
import { dataDir } from "@/lib/paths";
import { isSealed, open, seal, vaultState } from "@/lib/vault";

/**
 * Your mail and AI settings. Kept in one private file in the data folder —
 * never in the database, workflows, exports or logs, and secrets are never
 * sent back to the page.
 */
const Smtp = z.object({
  host: z.string().trim().min(1),
  port: z.coerce.number().int().min(1).max(65535),
  secure: z.boolean(), // true = TLS from the first byte (port 465)
  user: z.string().trim(),
  password: z.string(),
  fromName: z.string().trim().max(100).regex(/^[^\r\n<>"]*$/, "The sender name has characters that are not allowed."),
  fromAddress: z.email(),
});
const Ai = z.object({
  baseUrl: z.url({ protocol: /^https?$/ }),
  model: z.string().trim().min(1),
  apiKey: z.string(),
});
const Settings = z.object({
  smtp: Smtp.optional(),
  ai: Ai.optional(),
  acceptedTerms: z.object({ version: z.string(), at: z.string() }).optional(),
  /** People who asked not to be emailed. Lower case. */
  doNotEmail: z.array(z.string()).optional(),
  /** Which kinds of calls an outside agent (MCP) may make. Missing = all allowed. */
  mcp: z.object({ read: z.boolean(), prepare: z.boolean(), cancel: z.boolean() }).partial().optional(),
  /** Safety limits. Missing = the defaults in LIMIT_DEFAULTS. */
  limits: z.object({ emailsPerDay: z.number().int().min(1).max(2000), maxRows: z.number().int().min(1).max(5000) }).partial().optional(),
  /** Keys for outside agents: a fingerprint of each key, never the key. */
  agents: z.array(z.object({
    id: z.string(), name: z.string(), hash: z.string(), createdAt: z.string(),
    scopes: z.object({ read: z.boolean(), prepare: z.boolean(), cancel: z.boolean() }),
  })).optional(),
  schedules: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
});

export type SmtpSettings = z.infer<typeof Smtp>;
export type AiSettings = z.infer<typeof Ai>;
export type Settings = z.infer<typeof Settings>;

const file = () => join(dataDir(), "settings.json");

/** Secrets are unlocked in memory only, and locked again whenever the file is written. */
function unlock(s: Settings): Settings {
  return {
    ...s,
    ...(s.smtp ? { smtp: { ...s.smtp, password: open(s.smtp.password) } } : {}),
    ...(s.ai ? { ai: { ...s.ai, apiKey: open(s.ai.apiKey) } } : {}),
  };
}

export function readSettings(): Settings {
  if (!existsSync(file())) return {};
  let stored: Settings;
  try {
    stored = Settings.parse(JSON.parse(readFileSync(file(), "utf8")));
  } catch {
    // Keep the damaged file for you and start clean. The clean start has no do-not-email list and
    // default limits, so sending stays off until you have looked at Settings and confirmed.
    renameSync(file(), `${file()}.damaged`);
    return {};
  }
  const plain = unlock(stored);
  // A password saved before the keychain was available gets locked the next time we can.
  const loose = (stored.smtp?.password && !isSealed(stored.smtp.password)) || (stored.ai?.apiKey && !isSealed(stored.ai.apiKey));
  if (loose && vaultState().protected) writeSettings(plain);
  return plain;
}

/** True while a damaged settings file has been set aside and you have not confirmed it yet. */
export function settingsDamaged(): boolean {
  return existsSync(`${file()}.damaged`);
}

/** You have looked at Settings: the do-not-email list, limits, agents and schedules are what you want. */
export function acknowledgeDamaged() {
  if (settingsDamaged()) renameSync(`${file()}.damaged`, `${file()}.damaged-confirmed-${Date.now()}`);
}

export function publicSettings() {
  const { smtp, ai, doNotEmail = [] } = readSettings();
  return {
    damaged: settingsDamaged(),
    storage: vaultState(),
    signIns: profileState(dataDir("browser-profile")),
    doNotEmail,
    limits: limits(),
    agents: listAgents(),
    mcp: { read: true, prepare: true, cancel: true, ...(readSettings().mcp ?? {}) },
    smtp: smtp ? { ...smtp, password: "", hasPassword: Boolean(smtp.password) } : null,
    ai: ai ? { ...ai, apiKey: "", hasKey: Boolean(ai.apiKey) } : null,
  };
}

export const isThisComputer = (host: string) => ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host);

/**
 * A blank secret keeps the saved one — but only while it still goes to the same
 * server, so a changed address can never receive your old password.
 */
export function saveSettings(input: { smtp?: unknown; ai?: unknown }) {
  const current = readSettings();
  const next: Settings = { ...current };
  if (input.smtp === null) delete next.smtp;
  else if (input.smtp !== undefined) {
    const smtp = Smtp.parse(input.smtp);
    const old = current.smtp;
    if (!smtp.password && old && old.host === smtp.host && old.user === smtp.user && old.port === smtp.port) smtp.password = old.password;
    if (smtp.user && !smtp.password) throw new Error("Enter the mail password.");
    next.smtp = smtp;
  }
  if (input.ai === null) delete next.ai;
  else if (input.ai !== undefined) {
    const ai = Ai.parse(input.ai);
    const url = new URL(ai.baseUrl);
    if (url.protocol === "http:" && !isThisComputer(url.hostname)) throw new Error("Use an https:// address for an AI service on the internet.");
    if (!ai.apiKey && current.ai && new URL(current.ai.baseUrl).origin === url.origin) ai.apiKey = current.ai.apiKey;
    next.ai = ai;
  }
  writeSettings(next);
}

/** What is on disk right now, with secrets still locked. Null if there is no readable file. */
function rawStored(): Settings | null {
  try {
    return Settings.parse(JSON.parse(readFileSync(file(), "utf8")));
  } catch {
    return null;
  }
}

export function writeSettings(next: Settings) {
  // A secret that could not be unlocked here (key missing or changed) reads as "". Writing
  // that back would destroy it for good, so while the account is unchanged keep the stored lock.
  const raw = rawStored();
  const keepSmtp = !next.smtp?.password && raw?.smtp?.password && isSealed(raw.smtp.password) && raw.smtp.host === next.smtp?.host && raw.smtp.user === next.smtp?.user;
  const keepAi = !next.ai?.apiKey && raw?.ai?.apiKey && isSealed(raw.ai.apiKey) && raw.ai.baseUrl === next.ai?.baseUrl;
  const locked: Settings = {
    ...next,
    ...(next.smtp ? { smtp: { ...next.smtp, password: keepSmtp ? raw!.smtp!.password : seal(next.smtp.password) } } : {}),
    ...(next.ai ? { ai: { ...next.ai, apiKey: keepAi ? raw!.ai!.apiKey : seal(next.ai.apiKey) } } : {}),
  };
  // Write a new file and swap it in, so a crash cannot leave half a settings file.
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify(locked, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file());
}

export const termsAccepted = () => Boolean(process.env.DONEONCE_ACCEPTED) || readSettings().acceptedTerms?.version === LEGAL_VERSION;

export function acceptTerms() {
  writeSettings({ ...readSettings(), acceptedTerms: { version: LEGAL_VERSION, at: new Date().toISOString() } });
}

export const doNotEmail = () => readSettings().doNotEmail ?? [];

export const LIMIT_DEFAULTS = { emailsPerDay: 100, maxRows: 500 };
export const limits = () => ({ ...LIMIT_DEFAULTS, ...(readSettings().limits ?? {}) });

export function saveLimits(input: unknown) {
  const v = z.object({ emailsPerDay: z.number().int().min(1).max(2000), maxRows: z.number().int().min(1).max(5000) }).parse(input);
  writeSettings({ ...readSettings(), limits: v });
}

export function saveMcpScopes(input: unknown) {
  const v = z.object({ read: z.boolean(), prepare: z.boolean(), cancel: z.boolean() }).parse(input);
  writeSettings({ ...readSettings(), mcp: v });
}

export function saveDoNotEmail(text: string) {
  const list = [...new Set(text.split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter((a) => a.includes("@")))];
  writeSettings({ ...readSettings(), doNotEmail: list.slice(0, 5000) });
}
