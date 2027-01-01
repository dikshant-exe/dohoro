/**
 * Email and AI against fake local servers. Nothing leaves this computer.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it, before, after } from "node:test";
import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";

const BASE = "http://127.0.0.1:3100";
const headers = { "content-type": "application/json", authorization: "Bearer test-token" };

async function api(path: string, body?: unknown) {
  const res = await fetch(BASE + path, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as any };
}
async function upload(name: string, content: string) {
  const form = new FormData();
  form.append("file", new Blob([content]), name);
  const res = await fetch(`${BASE}/api/files`, { method: "POST", headers: { authorization: headers.authorization }, body: form });
  assert.equal(res.status, 200);
}

describe("real email and AI suggestions", () => {
  const received: ParsedMail[] = [];
  let smtp: SMTPServer;
  let ai: Server;
  let aiSaw = "";
  let signInDelay = 0; // real providers take a moment to sign in

  before(async () => {
    smtp = new SMTPServer({
      authOptional: false,
      allowInsecureAuth: true,
      disabledCommands: ["STARTTLS"],
      onAuth: (auth, _s, done) =>
        void setTimeout(() => (auth.password === "app-pass" ? done(null, { user: auth.username }) : done(new Error("bad login"))), signInDelay),
      onRcptTo: (address, _s, done) => done(address.address.startsWith("nobody@") ? Object.assign(new Error("no such user"), { responseCode: 550 }) : null),
      onData: (stream, session, done) => {
        void simpleParser(stream).then((mail) => {
          // Takes the message, then drops the line without answering: we can't know if it arrived.
          if (mail.subject?.includes("Drop")) return smtp.connections.forEach((c: any) => c._socket.destroy());
          received.push(mail);
          done();
        });
      },
    });
    await new Promise<void>((r) => smtp.listen(2525, "127.0.0.1", () => r()));
    ai = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        aiSaw = raw;
        const content = raw.includes("make it up")
          ? '{"subject":"Hi {Secret}","body":"x"}'
          : 'Sure: {"subject":"Hello {Name}","body":"Dear {Name}, your invoice is ready."}';
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((r) => ai.listen(4545, "127.0.0.1", () => r()));
  });
  after(async () => {
    await new Promise<void>((r) => smtp.close(() => r()));
    ai.close();
  });

  const account = { host: "127.0.0.1", port: 2525, secure: false, user: "sen", password: "app-pass", fromName: "Sen", fromAddress: "sen@example.com" };
  const list = async () => (await api("/api/email")).json.messages as any[];
  const approveAll = async () =>
    api("/api/email", { action: "approve", items: (await list()).filter((m) => m.status === "draft").map((m) => ({ id: m.id, contentHash: m.contentHash })) });

  it("keeps the password private", async () => {
    const saved = await api("/api/settings", { smtp: account });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.ok(!JSON.stringify((await api("/api/settings")).json).includes("app-pass"));
    // A blank password is kept for the same server only.
    assert.equal((await api("/api/settings", { smtp: { ...account, password: "" } })).status, 200);
    assert.equal((await api("/api/settings", { smtp: { ...account, host: "mail.evil.example", password: "" } })).status, 400);
    assert.equal((await api("/api/settings", { action: "test-email" })).status, 200);
    const before = received.length;
    assert.equal((await api("/api/settings", { action: "send-test" })).status, 200);
    assert.equal(received.length, before + 1);
    assert.equal((received.at(-1)!.to as any).text, "sen@example.com", "only ever to yourself");
    received.pop(); // later checks count the mail they send
    assert.equal(received.length, 0);
  });

  it("sends only approved mail, once, and never resends an unclear one", async () => {
    await upload("INV-1.txt", "invoice one");
    const made = await api("/api/email", {
      action: "compose",
      csv: "Name,Email,File\nAsha,asha@example.com,INV-1.txt\nBad,not-an-email,INV-1.txt\nGone,gone@example.com,missing.txt\nTwo,a@example.com;b@example.com,INV-1.txt\nNo,nobody@example.com,INV-1.txt\nDrop,drop@example.com,INV-1.txt\nAsha,asha@example.com,INV-1.txt",
      toColumn: "Email",
      attachmentColumn: "File",
      subject: "Invoice for {Name}",
      body: "Hello {Name}",
    });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.equal(made.json.added, 3);
    assert.deepEqual(made.json.blocked.map((b: any) => b.line), [3, 4, 5, 8]);

    assert.equal((await api("/api/email", { action: "send" })).json.total, 0, "drafts are not sent");
    await approveAll();
    const sent = await api("/api/email", { action: "send" });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    const byTo = Object.fromEntries((await list()).map((m) => [m.to, m.status]));
    assert.deepEqual(byTo, { "asha@example.com": "sent", "nobody@example.com": "failed", "drop@example.com": "uncertain" });
    assert.equal(received.length, 1);
    assert.equal(received[0]!.subject, "Invoice for Asha");
    assert.equal(received[0]!.attachments[0]!.content.toString(), "invoice one");

    await api("/api/email", { action: "send" });
    assert.equal(received.length, 1, "nothing is sent twice");
  });

  it("drops the approval when the text or the attached file changes", async () => {
    await upload("INV-2.txt", "original");
    await api("/api/email", { action: "compose", csv: "Email,File\nb@example.com,INV-2.txt", toColumn: "Email", attachmentColumn: "File", subject: "Two", body: "Hi" });
    await approveAll();
    await upload("INV-2.txt", "swapped after approval");
    await api("/api/email", { action: "send" });
    const row = (await list()).find((m) => m.to === "b@example.com");
    assert.equal(row.status, "draft");
    assert.equal(received.length, 1);

    await api("/api/email", { action: "edit", id: row.id, to: row.to, subject: row.subject, body: "Hi again" });
    await approveAll();
    await api("/api/email", { action: "edit", id: row.id, to: row.to, subject: row.subject, body: "Changed after approval" });
    assert.equal((await api("/api/email", { action: "send" })).json.total, 0);
  });

  it("a wrong password stops the batch before anything goes", async () => {
    await api("/api/settings", { smtp: { ...account, password: "wrong" } });
    await approveAll();
    assert.equal((await api("/api/email", { action: "send" })).status, 400);
    assert.ok((await list()).some((m) => m.status === "approved"), "still waiting, not lost");
  });

  it("respects people who asked not to be emailed", async () => {
    await api("/api/settings", { smtp: account });
    const compose = (to: string) =>
      api("/api/email", { action: "compose", csv: `Email\n${to}`, toColumn: "Email", subject: "News", body: "Hi", optOut: true });
    assert.equal((await compose("later@example.com")).json.added, 1);
    assert.equal((await compose("stay@example.com")).json.added, 1);
    await approveAll();
    // They ask to stop after the approval was given.
    await api("/api/settings", { doNotEmail: "Later@Example.com\nnot an address" });
    assert.deepEqual((await api("/api/settings")).json.doNotEmail, ["later@example.com"]);
    assert.equal((await compose("later@example.com")).json.added, 0);
    const before = received.length;
    await api("/api/email", { action: "send" });
    const sent = received.slice(before);
    assert.deepEqual(sent.map((m) => (m.to as any).text).filter((t) => /later|stay/.test(t)), ["stay@example.com"]);
    const mail = sent.find((m) => m.subject === "News")!;
    assert.match(mail.text!, /reply with the word unsubscribe/);
    assert.ok(mail.headers.get("list"), "mail apps get an unsubscribe button");
  });

  it("uses AI suggestions only as checked text", async () => {
    assert.equal((await api("/api/settings", { ai: { baseUrl: "http://example.com/v1", model: "m", apiKey: "k" } })).status, 400);
    await api("/api/settings", { ai: { baseUrl: "http://127.0.0.1:4545/v1", model: "fake", apiKey: "ai-key" } });
    const draft = await api("/api/ai", { action: "email", goal: "invoice reminder", columns: ["Name"] });
    assert.equal(draft.json.subject, "Hello {Name}", JSON.stringify(draft.json));
    assert.ok(!aiSaw.includes("asha@example.com"), "no list values are sent");
    assert.equal((await api("/api/ai", { action: "email", goal: "make it up", columns: ["Name"] })).status, 400);
    assert.ok(!JSON.stringify((await api("/api/settings")).json).includes("ai-key"));
  });

  it("stops at the daily limit, leaves the rest approved, and sends them once the limit is raised", async () => {
    await api("/api/settings", { smtp: account });
    assert.equal((await api("/api/email", { action: "compose", csv: "Email\nlimit1@example.com\nlimit2@example.com", toColumn: "Email", subject: "Limit", body: "Hi" })).status, 200);
    assert.equal((await approveAll()).status, 200);
    assert.equal((await api("/api/settings", { action: "limits", limits: { emailsPerDay: 1, maxRows: 500 } })).status, 200);
    const before = received.length;
    const held = (await api("/api/email", { action: "send" })).json;
    assert.equal(held.limitReached, true);
    assert.equal(held.sent, 0, "earlier tests already used today's allowance");
    assert.equal(received.length, before);
    assert.equal((await list()).filter((m) => m.status === "approved").length, 2, "still approved, not lost");
    await api("/api/settings", { action: "limits", limits: { emailsPerDay: 2000, maxRows: 500 } });
    const done = (await api("/api/email", { action: "send" })).json;
    assert.equal(done.sent, 2);
    assert.equal(received.length, before + 2);
  });

  it("sends an inbox draft exactly once when Send is pressed twice", { timeout: 120_000 }, async () => {
    const { readFileSync } = await import("node:fs");
    const pkg = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8").replaceAll(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, BASE));
    const id = (await api("/api/workflows", pkg)).json.workflowIds[0];
    await api(`/api/workflows/${id}/actions`, { action: "confirm-review" });
    const input = { recipient: "hello@blueridge.example", subject: "Twice", message: "m", attachment: "INV-1042" };
    const run = (await api("/api/runs", { workflowId: id, mode: "single", input, start: true })).json.runId;
    let state: any;
    for (let i = 0; i < 100 && state?.run.status !== "awaiting-review"; i++) {
      await new Promise((r) => setTimeout(r, 300));
      state = (await api(`/api/runs/${run}`)).json;
    }
    const draft = state.reviews[0];
    // Approving records the exact file, so it has to be among your uploaded files first.
    await upload(draft.payload.attachments[0].label, "invoice");
    assert.equal((await api(`/api/inbox/${draft.id}`, { action: "approve" })).status, 200);

    const before = received.length;
    signInDelay = 1500;
    const first = api(`/api/inbox/${draft.id}/send`, {});
    await new Promise((r) => setTimeout(r, 400));
    const second = await api(`/api/inbox/${draft.id}/send`, {});
    const done = await first;
    signInDelay = 0;
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(second.status, 409, JSON.stringify(second.json));
    assert.equal(received.length, before + 1);
  });

  it("adds an email once when the same list is prepared twice at the same moment", async () => {
    const list_ = { action: "compose", csv: "Email\n" + Array.from({ length: 40 }, (_, i) => `same${i}@example.com`).join("\n"), toColumn: "Email", subject: "Same moment", body: "Hi" };
    const [a, b] = await Promise.all([api("/api/email", list_), api("/api/email", list_)]);
    assert.equal(a.json.added + b.json.added, 40, `${a.json.added} and ${b.json.added}`);
    assert.equal((await list()).filter((m) => m.subject === "Same moment").length, 40);
  });

  it("refuses nonsense limits", async () => {
    assert.equal((await api("/api/settings", { action: "limits", limits: { emailsPerDay: 0, maxRows: 500 } })).status, 400);
    assert.equal((await api("/api/settings", { action: "limits", limits: { emailsPerDay: 5, maxRows: 99999 } })).status, 400);
  });
});
