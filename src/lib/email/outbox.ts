import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dataDir } from "@/lib/paths";
import { and, asc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { outbox } from "@/db/schema";
import { parseCsv } from "@/lib/csv";
import { userFile } from "@/lib/files";
import { doNotEmail, limits, settingsDamaged } from "@/lib/settings";
import { definitelyNotSent, mailSettings, transportFor, unreachable } from "@/lib/email/smtp";

/** Most emails in one list. Providers also cap what one account may send per day (the setting below). */
export const MAX_EMAILS = 100;

// One timestamp per email handed to the mail server, kept apart from the outbox
// so "Clear sent" cannot reset the count.
const sendLog = () => `${dataDir("logs")}/sent.log`;
export function sentInLastDay(): number {
  try {
    const since = Date.now() - 24 * 3600 * 1000;
    const times = readFileSync(sendLog(), "utf8").split("\n").filter(Boolean).map(Number).filter((t) => t > since);
    // Forget old lines so the file stays small.
    writeFileSync(sendLog(), times.map((t) => `${t}\n`).join(""));
    return times.length;
  } catch {
    return 0;
  }
}
const noteSent = () => appendFileSync(sendLog(), `${Date.now()}\n`);
export const OPT_OUT = "If you do not want more emails from me, reply with the word unsubscribe.";
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>".]+(\.[^\s@,;<>".]+)+$/;

export interface Message {
  to: string;
  subject: string;
  body: string;
  attachment: string | null;
}
export interface Blocked {
  line: number;
  reason: string;
}

function fileBytes(name: string): Buffer {
  const path = userFile(name);
  if (!path) throw new Error(`There is no uploaded file called "${name}".`);
  return readFileSync(path);
}

/** The fingerprint of an uploaded file's contents, or null if there is no such file. */
export function attachmentHash(name: string): string | null {
  try {
    return createHash("sha256").update(fileBytes(name)).digest("hex");
  } catch {
    return null;
  }
}

/** What an approval covers: the address, the words and the exact file. */
export function messageHash(m: Message): string {
  const file = m.attachment ? createHash("sha256").update(fileBytes(m.attachment)).digest("hex") : null;
  return createHash("sha256").update(JSON.stringify([m.to, m.subject, m.body, m.attachment, file])).digest("hex");
}

export function check(m: Message) {
  if (!EMAIL_RE.test(m.to)) throw new Error(`"${m.to}" is not one valid email address.`);
  if (!m.subject.trim() || /[\r\n]/.test(m.subject)) throw new Error("The subject must be one non-empty line.");
  if (!m.body.trim()) throw new Error("The message is empty.");
}

/** `{Column name}` in the templates is replaced with that row's value. */
export function fill(template: string, row: Record<string, string>): string {
  return template.replace(/\{([^{}\r\n]+)\}/g, (_, key: string) => {
    const value = Object.hasOwn(row, key.trim()) ? row[key.trim()] : undefined;
    if (value === undefined) throw new Error(`There is no column called "${key.trim()}".`);
    if (value === "") throw new Error(`"${key.trim()}" is empty in this row.`);
    return value;
  });
}

export function compose(opts: { csv: string; toColumn: string; subject: string; body: string; attachmentColumn?: string; optOut?: boolean }) {
  const { headers, rows, errors } = parseCsv(opts.csv);
  if (errors.length) throw new Error(errors[0]!.message);
  if (!headers.includes(opts.toColumn)) throw new Error("Choose which column holds the email address.");
  if (opts.attachmentColumn && !headers.includes(opts.attachmentColumn)) throw new Error("That attachment column is not in the list.");
  if (!rows.length) throw new Error("The list has no rows.");
  if (rows.length > MAX_EMAILS) throw new Error(`At most ${MAX_EMAILS} emails at a time. Split the list.`);

  const messages: Message[] = [];
  const blocked: Blocked[] = [];
  const seen = new Set<string>();
  const optedOut = new Set(doNotEmail());
  rows.forEach((row, i) => {
    const line = i + 2;
    try {
      const message: Message = {
        to: row[opts.toColumn]!.trim(),
        subject: fill(opts.subject, row).trim(),
        body: fill(opts.body, row) + (opts.optOut ? `\n\n${OPT_OUT}` : ""),
        attachment: opts.attachmentColumn ? row[opts.attachmentColumn]!.trim() || null : null,
      };
      if (opts.attachmentColumn && !message.attachment) throw new Error("The attachment cell is empty.");
      check(message);
      if (optedOut.has(message.to.toLowerCase())) throw new Error("This address is on your “do not email” list.");
      messageHash(message); // fails if the file is missing
      const key = JSON.stringify([message.to.toLowerCase(), message.subject]);
      if (seen.has(key)) throw new Error("Same address and subject as an earlier row.");
      seen.add(key);
      messages.push(message);
    } catch (err) {
      blocked.push({ line, reason: (err as Error).message });
    }
  });
  return { messages, blocked };
}

export const listOutbox = () => db.select().from(outbox).orderBy(asc(outbox.createdAt));

/** Returns how many were new. An identical email already on the list is not added again. */
export async function addDrafts(messages: Message[]) {
  const have = new Set((await listOutbox()).filter((r) => r.status !== "failed").map((r) => r.contentHash));
  let added = 0;
  for (const m of messages) {
    const contentHash = messageHash(m);
    if (have.has(contentHash)) continue;
    have.add(contentHash);
    await db.insert(outbox).values({ ...m, contentHash });
    added++;
  }
  return added;
}

const get = async (id: string) => (await db.select().from(outbox).where(eq(outbox.id, id)).limit(1))[0];

/** Editing always removes the approval. Also how you retry after checking your Sent folder. */
export async function editDraft(id: string, patch: Partial<Message>) {
  const row = await get(id);
  if (!row) throw new Error("That email no longer exists.");
  if (row.status === "sending" || row.status === "sent") throw new Error("That email has already gone.");
  const m: Message = { to: row.to, subject: row.subject, body: row.body, attachment: row.attachment, ...patch };
  check(m);
  await db.update(outbox).set({ ...m, contentHash: messageHash(m), approvedHash: null, status: "draft", error: null }).where(eq(outbox.id, id));
}

/** `seen` is the hash that was on screen, so you can't approve something that changed meanwhile. */
export async function approve(items: { id: string; contentHash: string }[]) {
  for (const item of items) {
    if (!item || typeof item.id !== "string") continue;
    const { id, contentHash } = item;
    const row = await get(id);
    if (!row || row.status !== "draft") continue;
    if (row.contentHash !== contentHash || messageHash(row) !== contentHash) {
      await db.update(outbox).set({ error: "This changed after you saw it. Save it again, then approve." }).where(eq(outbox.id, id));
      continue;
    }
    await db.update(outbox).set({ status: "approved", approvedHash: contentHash, error: null }).where(eq(outbox.id, id));
  }
}

/** Forget a queued inbox email that has certainly not gone. "sent" and "uncertain" stay. */
export async function dropUnsent(reviewId: string) {
  await db.delete(outbox).where(and(eq(outbox.reviewId, reviewId), inArray(outbox.status, ["draft", "approved", "failed"])));
}

export async function removeDraft(id: string) {
  // A message that went, or may have gone, is kept as the record that stops a second send.
  const [row] = await db.select().from(outbox).where(eq(outbox.id, id));
  if (row?.reviewId && ["sent", "uncertain"].includes(row.status)) throw new Error("This message was sent or may have been sent, so it is kept to prevent a second send.");
  await db.delete(outbox).where(and(eq(outbox.id, id), ne(outbox.status, "sending")));
}

const state = globalThis as typeof globalThis & { __doneonceSending?: boolean; __doneonceStop?: boolean };

/** Takes effect before the next message; the one being sent finishes. */
export function stopSending() {
  if (state.__doneonceSending) state.__doneonceStop = true;
}

/** Tidy the list. Inbox drafts stay, so they cannot be sent a second time. */
export async function clearSent() {
  await db.delete(outbox).where(and(eq(outbox.status, "sent"), isNull(outbox.reviewId)));
}

/** Send every approved email, one at a time, never twice. */
export async function sendApproved(ids?: string[]) {
  if (settingsDamaged()) {
    throw new Error("Your settings file was damaged and has been reset, which also emptied your do-not-email list. Open Settings, check it, and confirm before any email is sent.");
  }
  if (state.__doneonceSending) throw new Error("Already sending. Wait for it to finish.");
  state.__doneonceSending = true;
  state.__doneonceStop = false;
  try {
    const settings = mailSettings();
    const transport = transportFor(settings);
    // A wrong password or unreachable server stops here, with nothing sent.
    await transport.verify();

    const where = ids ? and(eq(outbox.status, "approved"), inArray(outbox.id, ids)) : eq(outbox.status, "approved");
    const queue = await db.select().from(outbox).where(where).orderBy(asc(outbox.createdAt));
    let sent = 0;
    let limitReached = false;
    const cap = limits().emailsPerDay;
    for (const row of queue) {
      if (state.__doneonceStop) break; // the rest stay approved
      // Mail providers block accounts that send too much. Stop before that, and leave the rest approved.
      if (sentInLastDay() >= cap) {
        limitReached = true;
        break;
      }
      const claimed = await db.update(outbox).set({ status: "sending" }).where(and(eq(outbox.id, row.id), eq(outbox.status, "approved"))).returning();
      const m = claimed[0];
      if (!m) continue;
      // Someone may have asked to stop after this was approved.
      if (doNotEmail().includes(m.to.toLowerCase())) {
        await db.update(outbox).set({ status: "failed", approvedHash: null, error: "Not sent: this address is on your “do not email” list." }).where(eq(outbox.id, m.id));
        continue;
      }
      let content: Buffer | null = null;
      try {
        content = m.attachment ? fileBytes(m.attachment) : null;
        if (messageHash(m) !== m.approvedHash) throw new Error("changed");
      } catch {
        await db.update(outbox).set({ status: "draft", approvedHash: null, error: "The attachment changed after approval. Review it again." }).where(eq(outbox.id, m.id));
        continue;
      }
      try {
        await transport.sendMail({
          from: { name: settings.fromName, address: settings.fromAddress },
          to: { name: "", address: m.to },
          subject: m.subject,
          text: m.body,
          // Lets mail apps show their own unsubscribe button.
          list: m.body.includes(OPT_OUT) ? { unsubscribe: { url: `mailto:${settings.fromAddress}?subject=unsubscribe` } } : undefined,
          attachments: content ? [{ filename: m.attachment!, content }] : [],
        });
        sent++;
        noteSent();
        await db.update(outbox).set({ status: "sent", sentAt: new Date(), error: null }).where(eq(outbox.id, m.id));
      } catch (err) {
        // The server cannot be reached at all: this one and the rest certainly did not go. Stop here.
        if (unreachable(err)) {
          await db.update(outbox).set({ status: "approved", error: "Not sent: the mail server could not be reached. Try again." }).where(eq(outbox.id, m.id));
          break;
        }
        const failed = definitelyNotSent(err);
        await db
          .update(outbox)
          .set({
            status: failed ? "failed" : "uncertain",
            error: failed ? (err as Error).message : "The connection dropped while sending. Check your Sent folder before trying again.",
          })
          .where(eq(outbox.id, m.id));
      }
    }
    return { sent, total: queue.length, limitReached, dailyLimit: cap };
  } finally {
    state.__doneonceSending = false;
  }
}

/** If the app closed mid-send we cannot know whether it went. */
export async function recoverOutbox() {
  // An email sent from the review inbox is queued only while you press Send. One still waiting means
  // Dohoro stopped before it went: it must not wait on the Email page. The draft stays in the inbox.
  await db.delete(outbox).where(and(eq(outbox.status, "approved"), isNotNull(outbox.reviewId)));
  await db
    .update(outbox)
    .set({ status: "uncertain", error: "Dohoro closed while sending this. Check your Sent folder before trying again." })
    .where(eq(outbox.status, "sending"));
}
