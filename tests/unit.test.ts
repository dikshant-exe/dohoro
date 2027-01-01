import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, preflight, inferColumnType, toCsv } from "../src/lib/csv";
import { substitute, substituteSafe, transform, resolveBindings } from "../src/lib/runtime/template";
import { validateSpec, stripSecrets, findSecrets, workflowPackageSchema } from "../src/lib/workflow/schema";
import { isSensitiveField, sanitizeEvent, locatorsFor } from "../src/lib/recorder/events";
import { hashContent } from "../src/lib/store";
import { suggestMapping, applyMapping, duplicateKeyFor } from "../src/lib/preflight";
import { ATTACHMENT_INDEX, SAMPLE_CSV } from "../src/lib/portal/data";
import { compileRecording, inferInput } from "../src/lib/compile";
import { validateRunInput } from "../src/lib/validate";

const inputs = [
  { id: "recipient", label: "Recipient", type: "email", required: true },
  { id: "subject", label: "Subject", type: "string", required: true },
  { id: "message", label: "Message", type: "text", required: true },
  { id: "attachment", label: "Attachment", type: "file-id", required: true },
];

describe("CSV parsing", () => {
  it("parses quoted fields, embedded commas and CRLF", () => {
    const parsed = parseCsv('a,b\r\n"x,1","line\n2"\r\n');
    assert.deepEqual(parsed.headers, ["a", "b"]);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0]!.a, "x,1");
    assert.equal(parsed.rows[0]!.b, "line\n2");
  });

  it("reports ragged rows", () => {
    const parsed = parseCsv("a,b\n1,2,3\n");
    assert.ok(parsed.errors.some((e) => e.line === 2));
  });

  it("infers column types", () => {
    assert.equal(inferColumnType(["a@b.com", "c@d.com"]), "email");
    assert.equal(inferColumnType(["1", "2.5"]), "number");
    assert.equal(inferColumnType(["2026-01-01"]), "date");
    assert.equal(inferColumnType(["x"]), "string");
  });
});

describe("Preflight: the deliberate failures in the sample CSV", () => {
  const parsed = parseCsv(SAMPLE_CSV);
  const mapping = suggestMapping(parsed.headers, parsed.rows, inputs);
  const { rows, columnMapping } = applyMapping(parsed.rows, mapping);

  const run = () =>
    preflight({
      rows,
      mapping: columnMapping,
      inputs,
      duplicateKey: duplicateKeyFor(parsed.headers),
      attachments: ATTACHMENT_INDEX,
    });

  it("blocks an invalid email address", () => {
    const result = run();
    assert.ok(result.issues.some((i) => i.code === "invalid-email" && i.message.includes("accounts@cobaltfitness")));
  });

  it("blocks a missing attachment by explicit identifier", () => {
    const result = run();
    const issue = result.issues.find((i) => i.code === "missing-attachment");
    assert.ok(issue, "expected a missing attachment issue");
    assert.ok(issue!.message.includes("INV-9999"));
    assert.ok(issue!.hint!.includes("blocked"));
  });

  it("blocks duplicate rows using a user-visible key", () => {
    const result = run();
    assert.equal(result.duplicates.length, 1);
    assert.ok(result.duplicates[0]!.rowKey.includes("Blue Ridge Studio"));
    const dupIssues = result.issues.filter((i) => i.code === "duplicate-key");
    assert.equal(dupIssues.length, 1, "only the later occurrence is blocked");
    assert.equal(dupIssues[0]!.rowIndex, 2, "row 4 (the second Blue Ridge row) is blocked");
  });

  it("leaves exactly the three healthy rows eligible", () => {
    const result = run();
    assert.equal(result.eligible.length, 3);
    assert.deepEqual(
      result.eligible.map((e) => e.input.attachment),
      ["INV-1041", "INV-1042", "INV-1045"],
    );
    assert.deepEqual(
      result.eligible.map((e) => e.input.recipient),
      ["billing@aurorabakery.example", "hello@blueridge.example", "finance@everlinemedia.example"],
    );
  });

  it("blocks an ambiguous attachment match rather than guessing", () => {
    const result = preflight({
      rows: [{ contact_email: "a@b.com", invoice_number: "INV-1" }],
      mapping: { recipient: "contact_email", attachment: "invoice_number" },
      inputs: [inputs[0]!, inputs[3]!],
      duplicateKey: ["contact_email"],
      attachments: [
        { id: "INV-1", file: "copy-a.pdf", label: "a" },
        { id: "INV-1", file: "copy-b.pdf", label: "b" },
      ],
    });
    assert.ok(result.issues.some((i) => i.code === "ambiguous-attachment"));
    assert.equal(result.eligible.length, 0);
  });

  it("blocks when a mapped column is missing", () => {
    const result = preflight({
      rows: [{ contact_email: "a@b.com" }],
      mapping: { recipient: "contact_email", subject: "subject_line" },
      inputs: [inputs[0]!, inputs[1]!],
      duplicateKey: ["contact_email"],
    });
    assert.ok(result.issues.some((i) => i.code === "missing-column"));
  });
});

describe("Deterministic parameter substitution", () => {
  it("substitutes placeholders", () => {
    assert.equal(substitute("Hi {{name}}, due {{date}}", { name: "Marta", date: "2026-03-01" }), "Hi Marta, due 2026-03-01");
  });

  it("reports missing values instead of silently blanking them", () => {
    assert.throws(() => substitute("To {{recipient}}", {}), /Missing value for: recipient/);
    const safe = substituteSafe("To {{recipient}} and {{cc}}", { recipient: "a@b.com" });
    assert.deepEqual(safe.missing, ["cc"]);
  });

  it("applies transforms", () => {
    assert.equal(transform("  hi ", "trim"), "hi");
    assert.equal(transform("ABC", "lower"), "abc");
    assert.equal(transform("1240", "currency"), "1240.00");
    assert.equal(transform("March 1, 2026", "date-iso"), "2026-03-01");
  });

  it("resolves bindings from inputs", () => {
    const { values, missing } = resolveBindings([{ input: "recipient", transform: "trim" }], { recipient: " a@b.com " });
    assert.equal(values.recipient, "a@b.com");
    assert.deepEqual(missing, []);
  });
});

describe("Workflow schema", () => {
  const minimal = {
    schemaVersion: 1,
    id: "wf_test",
    version: 1,
    name: "Test workflow",
    allowedOrigins: ["http://localhost:3000/portal"],
    steps: [
      { id: "s1", kind: "navigate", label: "Open portal", locators: [{ strategy: "url", value: "http://localhost:3000/portal", weight: 90 }] },
    ],
  };

  it("accepts a valid spec", () => {
    const result = validateSpec(minimal);
    assert.ok(result.ok);
  });

  it("rejects unknown action kinds (allowlist enforcement)", () => {
    const bad = { ...minimal, steps: [{ ...(minimal.steps[0] as object), kind: "run-arbitrary-code" }] };
    const result = validateSpec(bad);
    assert.ok(!result.ok);
    assert.ok(result.errors.length > 0);
  });

  it("rejects a spec with no steps or no origins", () => {
    assert.ok(!validateSpec({ ...minimal, steps: [] }).ok);
    assert.ok(!validateSpec({ ...minimal, allowedOrigins: [] }).ok);
  });
});

describe("Secret handling in exports and logs", () => {
  it("finds and strips secret-looking keys", () => {
    const payload = { name: "wf", apiKey: "sk-123", nested: { password: "x", ok: 1 }, note: "bearer abcdefghijklmno" };
    const hits = findSecrets(payload);
    assert.ok(hits.some((h) => h.includes("apiKey")));
    assert.ok(hits.some((h) => h.includes("password")));
    const clean = stripSecrets(payload) as Record<string, unknown>;
    assert.ok(!("apiKey" in clean));
    assert.ok(!("password" in (clean.nested as Record<string, unknown>)));
    assert.equal((clean as { name: string }).name, "wf");
  });

  it("produces a valid package", () => {
    const pkg = workflowPackageSchema.safeParse({
      packageVersion: 1,
      exportedAt: new Date().toISOString(),
      workflows: [],
      includes: { runData: false, credentials: false, sessionState: false, evidence: true },
    });
    assert.ok(pkg.success);
  });
});

describe("Recorder sanitisation", () => {
  it("masks password fields before the value leaves the page", () => {
    assert.equal(isSensitiveField({ type: "password" }).sensitive, true);
    assert.equal(isSensitiveField({ nameAttr: "api_token" }).sensitive, true);
    assert.equal(isSensitiveField({ label: "Recipient" }).sensitive, false);
  });

  it("drops redacted values from stored events", () => {
    const ev = sanitizeEvent({
      seq: 1, ts: "now", origin: "http://localhost:3000", url: "http://localhost:3000/portal",
      type: "fill", redacted: true, redactionReason: "password field", value: "hunter2",
      target: { tag: "input", type: "password" }, source: "in-app",
    });
    assert.equal((ev as { value?: string }).value, undefined);
    assert.equal(ev.redacted, true);
  });

  it("rejects malformed events", () => {
    assert.throws(() => sanitizeEvent({ seq: 1, type: "teleport" }));
  });

  it("prefers semantic locators over CSS", () => {
    const locs = locatorsFor({ tag: "button", role: "button", name: "Create draft", testId: "create-draft", css: "body > div > button" });
    assert.equal(locs[0]!.strategy, "testid");
    assert.ok(locs.findIndex((l) => l.strategy === "role") < locs.findIndex((l) => l.strategy === "css"));
  });
});

describe("Approval binding", () => {
  it("changes the content hash when the reviewed content changes", () => {
    const base = { to: "a@b.com", subject: "s", body: "b", attachments: [] };
    const edited = { ...base, body: "b (edited)" };
    assert.notEqual(hashContent(base), hashContent(edited));
    assert.equal(hashContent(base), hashContent({ ...base }));
  });
});

describe("Compilation", () => {
  const events = [
    { seq: 1, ts: "2026-01-01T00:00:00Z", origin: "http://localhost:3000", url: "http://localhost:3000/portal", type: "navigate", redacted: false, target: { tag: "document" }, source: "in-app" },
    { seq: 2, ts: "2026-01-01T00:00:01Z", origin: "http://localhost:3000", url: "http://localhost:3000/portal", type: "click", redacted: false, target: { tag: "a", role: "link", name: "Aurora Bakery", href: "http://localhost:3000/portal/clients/aurora-bakery" }, source: "in-app" },
    { seq: 3, ts: "2026-01-01T00:00:02Z", origin: "http://localhost:3000", url: "http://localhost:3000/portal/clients/aurora-bakery/compose/inv-1041", type: "fill", redacted: false, target: { tag: "input", type: "email", label: "To", nameAttr: "to" }, value: "billing@aurorabakery.example", source: "in-app" },
    { seq: 4, ts: "2026-01-01T00:00:03Z", origin: "http://localhost:3000", url: "http://localhost:3000/portal/clients/aurora-bakery/compose/inv-1041", type: "fill", redacted: false, target: { tag: "input", label: "Subject", nameAttr: "subject" }, value: "Invoice INV-1041", source: "in-app" },
    { seq: 5, ts: "2026-01-01T00:00:04Z", origin: "http://localhost:3000", url: "http://localhost:3000/portal/clients/aurora-bakery/compose/inv-1041", type: "select", redacted: false, target: { tag: "select", label: "Attachment", nameAttr: "attachment" }, value: "INV-1041.pdf", source: "in-app" },
    { seq: 6, ts: "2026-01-01T00:00:05Z", origin: "http://localhost:3000", url: "http://localhost:3000/portal/clients/aurora-bakery/compose/inv-1041", type: "click", redacted: false, target: { tag: "button", role: "button", name: "Create draft", testId: "create-draft" }, source: "in-app" },
  ];

  it("turns observed actions into an allowlisted, parameterised workflow", () => {
    const result = compileRecording({ recordingId: "rec-1234-5678", events });
    assert.ok(!("error" in result), ("error" in result ? result.error : ""));
    const spec = result.spec;
    assert.ok(spec.steps.some((s) => s.kind === "draft"));
    assert.ok(spec.steps.some((s) => s.kind === "navigate"));
    assert.deepEqual(spec.inputs.map((i) => i.id).sort(), ["attachment", "recipient", "subject"]);
    const recipientStep = spec.steps.find((s) => s.bindings.some((b) => b.input === "recipient"));
    assert.ok(recipientStep, "recipient must be bound to a step");
    assert.equal(spec.review.required, true);
    assert.ok(spec.allowedOrigins.every((o) => o.startsWith("http://localhost:3000")));
    assert.ok(spec.steps.every((s) => ["navigate", "click", "fill", "select", "wait", "extract", "download", "transform", "template", "draft", "review"].includes(s.kind)));
  });

  it("follows the record named by the row instead of replaying one client's link", () => {
    const base = { ts: "2026-01-01T00:00:00Z", origin: "http://127.0.0.1:3000", url: "http://127.0.0.1:3000/portal", source: "in-app" };
    const events = [
      { ...base, seq: 1, type: "click", target: { tag: "a", text: "Aurora billing@aurorabakery.example", href: "http://127.0.0.1:3000/portal/clients/aurora-bakery" } },
      { ...base, seq: 2, type: "click", target: { tag: "a", text: "Prepare invoice email", href: "http://127.0.0.1:3000/portal/clients/aurora-bakery/compose/inv-1041" } },
      { ...base, seq: 3, type: "fill", value: "billing@aurorabakery.example", target: { tag: "input", type: "email", label: "To", nameAttr: "to" } },
      { ...base, seq: 4, type: "select", value: "INV-1041", target: { tag: "select", label: "Attachment", nameAttr: "attachment" } },
    ];
    const result = compileRecording({ recordingId: "abcdefgh-1", events });
    assert.ok(!("error" in result));
    const [first, second] = result.spec.steps;
    assert.equal(first!.locators[0]!.value, 'a:has-text("{{recipient}}")');
    assert.equal(second!.locators[0]!.value, 'a[href$="/compose/{{attachment}}" i]');
    assert.equal(first!.ambiguity?.resolved, false, "the inference is shown for review");
  });

  it("keeps only the final value when one field was typed in bursts", () => {
    const base = { ts: "2026-01-01T00:00:00Z", origin: "http://127.0.0.1:3000", url: "http://127.0.0.1:3000/portal", source: "in-app", type: "fill" };
    const target = { tag: "input", label: "Subject", nameAttr: "subject" };
    const result = compileRecording({ recordingId: "abcdefgh-2", events: [{ ...base, seq: 1, value: "Invo", target }, { ...base, seq: 2, value: "Invoice", target }] });
    assert.ok(!("error" in result));
    assert.equal(result.spec.steps.length, 1);
    assert.equal(result.spec.inputs[0]!.example, "Invoice");
  });

  it("never invents a step for an unobserved action", () => {
    const result = compileRecording({ recordingId: "rec-1234-5678", events: events.slice(0, 2) });
    assert.ok(!("error" in result));
    const kinds = result.spec.steps.map((s) => s.kind);
    assert.ok(!kinds.includes("fill"));
    assert.ok(!kinds.includes("draft"));
  });

  it("marks sensitive captures as runtime-supplied instead of storing the value", () => {
    const withSecret = [
      ...events,
      { seq: 7, ts: "2026-01-01T00:00:06Z", origin: "http://localhost:3000", url: "http://localhost:3000/portal", type: "fill", redacted: true, redactionReason: "password field", target: { tag: "input", type: "password", label: "Password" }, source: "in-app" },
    ];
    const result = compileRecording({ recordingId: "rec-1234-5678", events: withSecret });
    assert.ok(!("error" in result));
    const pw = result.spec.inputs.find((i) => i.runtimeSupplied);
    assert.ok(pw, "sensitive input should be marked runtime-supplied");
    assert.ok(!JSON.stringify(result.spec.inputs).includes("hunter"));
  });

  it("rejects a recording with no actions", () => {
    const result = compileRecording({ recordingId: "rec-empty", events: [] });
    assert.ok("error" in result);
  });
});

describe("Dates are calendar dates in every timezone", () => {
  it("does not shift a day", () => {
    assert.equal(transform("2026-03-01", "date-iso"), "2026-03-01");
    assert.equal(transform("March 1, 2026", "date-iso"), "2026-03-01");
  });
});

describe("Run input validation", () => {
  const spec = validateSpec({
    schemaVersion: 1, id: "wf", version: 1, name: "wf", allowedOrigins: ["http://localhost:3000/portal"],
    inputs: [
      { id: "recipient", label: "Recipient", type: "email", required: true },
      { id: "amount", label: "Amount", type: "number", required: false },
    ],
    steps: [{ id: "s1", kind: "navigate", label: "x", locators: [{ strategy: "url", value: "http://localhost:3000/portal", weight: 90 }] }],
  });
  assert.ok(spec.ok);

  it("flags missing and malformed values", () => {
    const issues = validateRunInput(spec.spec, {});
    assert.ok(issues.some((i) => i.inputId === "recipient"));
    const bad = validateRunInput(spec.spec, { recipient: "not-an-email", amount: "abc" });
    assert.ok(bad.some((i) => i.inputId === "recipient"));
    assert.ok(bad.some((i) => i.inputId === "amount"));
    assert.equal(validateRunInput(spec.spec, { recipient: "a@b.com", amount: "12.5" }).length, 0);
  });
});

describe("Result export", () => {
  it("quotes values containing commas and quotes", () => {
    const csv = toCsv(["a", "b"], [['x,y', 'say "hi"']]);
    assert.equal(csv, 'a,b\r\n"x,y","say ""hi"""');
  });
});

describe("input that cannot be read is reported, not dropped", () => {
  it("a quote that is never closed is an error on its line", () => {
    const parsed = parseCsv('a,b\n1,"two\n3,4\n5,6\n');
    assert.equal(parsed.errors.length, 1);
    assert.equal(parsed.errors[0]!.line, 2);
    assert.match(parsed.errors[0]!.message, /never closed/);
    assert.deepEqual(parseCsv('a,b\n1,"two\nlines"\n').errors, []);
  });

  it("a broken expected-format pattern cannot be saved", () => {
    const spec = JSON.parse(readFileSync("examples/invoice-email.dohoro.json", "utf8")).workflows[0];
    assert.equal(validateSpec(spec).ok, true);
    spec.inputs[0].pattern = "(unclosed";
    assert.equal(validateSpec(spec).ok, false);
  });
});

describe("dropdowns that sound like attachments", () => {
  const select = (value: string) => inferInput({ type: "select", value, target: { label: "Document type" } } as never).type;

  it("is an attachment only when the value is one of the sample portal's files", () => {
    assert.equal(select("INV-1041"), "file-id");
    assert.equal(select("Passport"), "string");
  });
});

describe("what typed data can travel", () => {
  it("a shared workflow loses what addresses carry, and keeps placeholders", async () => {
    const { withoutAddressData } = await import("../src/lib/workflow/share");
    const out = withoutAddressData({
      url: "https://shop.example/search?q=jane%40private.org&page={{page}}#secret=1",
      css: 'a[href="/find?name=Jane"]',
      route: "https://app.example/#/clients?name=Jane",
      plain: "https://app.example/clients",
    });
    assert.equal(out.removed, true);
    assert.deepEqual(out.value, {
      url: "https://shop.example/search?page={{page}}",
      css: 'a[href="/find"]',
      route: "https://app.example/#/clients",
      plain: "https://app.example/clients",
    });
    assert.equal(withoutAddressData({ url: "https://a.example/x" }).removed, false);
  });

  it("card security codes and PINs are dropped by the server even if the recorder sent them", () => {
    for (const nameAttr of ["cvv", "cvc", "card_pin", "PIN", "securityCode", "security code"]) {
      const event = sanitizeEvent({ seq: 1, type: "fill", ts: new Date().toISOString(), origin: "https://a.example", url: "https://a.example/pay", redacted: false, value: "123", target: { tag: "input", type: "text", nameAttr } });
      assert.equal(event.redacted, true, nameAttr);
      assert.equal("value" in event && event.value !== undefined, false, nameAttr);
    }
    assert.equal(isSensitiveField({ nameAttr: "shipping_address" }).sensitive, false, "not every word with those letters");
  });

  it("the browser extension and the server use the same list of sensitive names", () => {
    const list = (file: string) => /const SENSITIVE(?:_NAME)? =\s*(\/.+\/i);/.exec(readFileSync(file, "utf8"))![1];
    assert.equal(list("extension/content.js"), list("src/lib/recorder/events.ts"));
  });
});
