import nodemailer from "nodemailer";
import { isThisComputer, readSettings, type SmtpSettings } from "@/lib/settings";

export function mailSettings(): SmtpSettings {
  const smtp = readSettings().smtp;
  if (!smtp) throw new Error("Add your email account in Settings first.");
  return smtp;
}

export function transportFor(s: SmtpSettings) {
  return nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.secure,
    requireTLS: !s.secure && !isThisComputer(s.host), // never send a password in clear text
    ignoreTLS: isThisComputer(s.host) && !s.secure,
    auth: s.user ? { user: s.user, pass: s.password } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

/** The connection was never made, so nothing was handed over. */
export const unreachable = (err: unknown) => (err as { syscall?: string }).syscall === "connect";

/**
 * Did the server definitely NOT accept the message? Only then is it safe to
 * call it "failed". Anything unclear is "uncertain" and is never resent on its own.
 */
export function definitelyNotSent(err: unknown): boolean {
  const e = err as { code?: string; command?: string; responseCode?: number };
  if (typeof e.responseCode === "number" && e.responseCode >= 400) return true;
  if (e.code && ["EAUTH", "EENVELOPE", "EDNS", "ETLS"].includes(e.code)) return true;
  return /^(EHLO|HELO|STARTTLS|AUTH|MAIL|RCPT)/.test(e.command ?? "");
}
