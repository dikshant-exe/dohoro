import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hardenImported } from "../src/lib/workflow/imported";
import { toCsv } from "../src/lib/csv";

// Attacks that once worked, or must never start working. Needs the app on 127.0.0.1:3100.
import { runnerValue } from "../src/lib/access";
const BASE = "http://127.0.0.1:3100";
const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(BASE + path, {
    method: "POST",
    headers: { authorization: "Bearer test-token", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const shared = (url: string, origin: string, extra: object[] = []) => ({
  schemaVersion: 1, id: "x", version: 1, name: "Shared by a stranger", allowedOrigins: [origin],
  inputs: [{ id: "a", label: "A", type: "string", pattern: "(a+)+$" }],
  steps: [{ id: "1", kind: "navigate", label: "go", locators: [{ strategy: "url", value: url }] }, ...extra],
  provenance: { reviewedAt: "2026-01-01", notes: [] },
});

describe("hostile input", () => {
  it("refuses a shared workflow that opens anything but a website", async () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi"]) {
      const res = await send("/api/workflows", shared(url, url.slice(0, 1)));
      assert.equal(res.status, 422, url);
    }
  });

  it("makes every click in a shared workflow ask first", () => {
    const spec = shared("https://bank.example/", "https://bank.example", [
      { id: "2", kind: "click", label: "Next", locators: [{ strategy: "text", value: "Delete account" }], approval: false },
    ]);
    const out = hardenImported(spec as never, "3100");
    assert.ok("spec" in out);
    assert.equal(out.spec.steps[1]!.approval, true);
    assert.equal(out.spec.steps[1]!.retries.max, 0);
    assert.equal(out.spec.provenance.reviewedAt, undefined);
    assert.equal(out.spec.inputs[0]!.pattern, undefined);
  });

  it("stops the automation browser from using Dohoro itself", async () => {
    const marked = { "x-doneonce-runner": "1", origin: BASE };
    assert.equal((await send("/api/email", { action: "send" }, marked)).status, 403);
    assert.equal((await fetch(`${BASE}/settings`, { headers: marked })).status, 403);
    assert.equal((await fetch(`${BASE}/portal`, { headers: marked })).status, 401, "the marker alone opens nothing");
    assert.equal((await fetch(`${BASE}/portal`, { headers: { "x-doneonce-runner": runnerValue() } })).status, 200);
  });

  it("answers an odd access token with a refusal, not a server error", async () => {
    // Same length as the real token in characters, but longer in bytes.
    const res = await fetch(`${BASE}/api/runs`, { method: "POST", headers: { authorization: "Bearer test-tok\u00e9n", "content-type": "application/json", origin: BASE }, body: "{}" });
    assert.ok(res.status < 500, `got ${res.status}`);
  });

  it("makes typing into a shared workflow's pages ask first", () => {
    const spec = shared("https://bank.example/", "https://bank.example", [
      { id: "2", kind: "fill", label: "Amount", locators: [{ strategy: "label", value: "Amount" }], approval: false, bindings: [{ value: "{{amount}}", input: "amount", transform: "none" }] },
    ]);
    const out = hardenImported(spec as never, "3100");
    assert.ok("spec" in out);
    if ("spec" in out) assert.equal(out.spec.steps[1]!.approval, true);
  });

  it("does not let two steps share one approval", async () => {
    const twin = { id: "2", kind: "click", label: "Next", locators: [{ strategy: "text", value: "Next" }] };
    const res = await send("/api/workflows", shared("https://bank.example/", "https://bank.example", [twin, twin]));
    assert.equal(res.status, 422);
  });

  it("makes a shared drag step ask first, with no retries", () => {
    const spec = shared("https://bank.example/", "https://bank.example", [
      { id: "2", kind: "drag", label: "Move", locators: [{ strategy: "text", value: "Funds" }], dropTarget: [{ strategy: "text", value: "Outgoing" }], approval: false },
    ]);
    const out = hardenImported(spec as never, "3100");
    assert.ok("spec" in out);
    assert.equal(out.spec.steps[1]!.approval, true);
    assert.equal(out.spec.steps[1]!.retries.max, 0);
  });

  it("gates downloads and treats a local service that is not the sample as a real site", () => {
    const spec = shared("http://127.0.0.1:8080/admin", "http://127.0.0.1:8080", [
      { id: "2", kind: "download", label: "Get", locators: [{ strategy: "text", value: "Delete" }], approval: false },
    ]);
    const out = hardenImported(spec as never, "3100");
    assert.ok("spec" in out);
    assert.equal(out.spec.steps[1]!.approval, true);
  });

  it("points an example made on another port at this app's sample portal", () => {
    const out = hardenImported(shared("http://127.0.0.1:3000/portal", "http://127.0.0.1:3000") as never, "3100");
    assert.ok("spec" in out);
    assert.deepEqual(out.spec.allowedOrigins, ["http://127.0.0.1:3100"]);
    assert.equal(out.spec.steps[0]!.locators[0]!.value, "http://127.0.0.1:3100/portal");
  });

  it("does not freeze on an endless value", async () => {
    const started = Date.now();
    const res = await send("/api/email", { action: "compose", csv: `email\na@${".".repeat(200_000)} `, toColumn: "email", subject: "s", body: "b" });
    assert.ok(res.status < 500);
    assert.ok(Date.now() - started < 3000);
  });

  it("does not put built-in object text into an email", async () => {
    const res = await send("/api/email", { action: "compose", csv: "email\na@b.co", toColumn: "email", subject: "{constructor}", body: "{toString}" });
    const json = await res.json();
    assert.equal(json.added, 0);
    assert.equal(json.blocked.length, 1);
  });

  it("survives junk without a server error", async () => {
    const tries: [string, unknown][] = [
      ["/api/email", { action: "approve", items: [null, 1, {}] }],
      ["/api/email", `{"action":"compose","csv":"${"a".repeat(6 * 1024 * 1024)}"}`],
      ["/api/workflows", "[".repeat(100_000)],
      ["/api/runs", { workflowId: { a: 1 } }],
      ["/api/preflight", { workflowId: 5, csv: {} }],
    ];
    for (const [path, body] of tries) {
      const res = await send(path, body);
      assert.ok(res.status < 500, `${path} gave ${res.status}`);
      assert.doesNotMatch(await res.text(), /TypeError|destructure| at /);
    }
  });

  it("shortens a huge file name instead of failing", async () => {
    const form = new FormData();
    form.append("file", new Blob(["x"]), `${"a".repeat(400)}.txt`);
    const res = await fetch(`${BASE}/api/files`, { method: "POST", headers: { authorization: "Bearer test-token" }, body: form });
    assert.equal(res.status, 200);
    const { saved } = await res.json();
    // Forty characters, then a mark taken from the whole name, so two long names cannot collide.
    assert.match(saved[0], /^a{40}-[0-9a-f]{8}\.txt$/);
  });

  it("cannot be framed and does not load anything from outside", async () => {
    const res = await fetch(BASE);
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    assert.equal(res.headers.get("x-powered-by"), null);
  });

  it("keeps spreadsheet formulas as text in exported results", () => {
    assert.equal(toCsv(["a", "b"], [['=HYPERLINK("x")', -5]]), 'a,b\r\n"\'=HYPERLINK(""x"")",-5');
  });
});
