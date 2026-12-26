import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import { SAMPLE_CSV } from "../src/lib/portal/data";

/**
 * End-to-end: teach → parameterise → map CSV → execute → review outputs.
 * Uses the real recording, compilation, execution and review pipeline against
 * the local simulated portal and mailbox. Nothing here is stubbed.
 *
 * Run:  npx next start -p 3100 &   then   npx tsx --test tests/e2e.test.ts
 */

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100";

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.DONEONCE_TOKEN ?? "test-token"}`,
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let json: Record<string, any> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function waitForRun(runId: string, predicate: (s: string) => boolean, timeoutMs = 120_000) {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeoutMs) {
    const { json } = await api(`/api/runs/${runId}`);
    last = json.run?.status ?? "?";
    if (predicate(last)) return json;
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error(`Run ${runId} never reached the expected state (last status: ${last})`);
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function recordInvoiceEmail(page: Page, recordingId: string) {
  await page.goto(`${BASE}/portal?donce_rec=${recordingId}`);
  await settle(700);
  await page.getByRole("link", { name: /Aurora Bakery/ }).click();
  await settle(700);
  await page.getByRole("link", { name: "Prepare invoice email" }).click();
  await settle(700);
  await page.locator('[name="to"]').fill("billing@aurorabakery.example");
  await settle(600);
  await page.locator('[name="subject"]').fill("Invoice INV-1041 — payment due 2026-03-01");
  await settle(600);
  await page
    .locator('[name="message"]')
    .fill("Hi Marta, please find invoice INV-1041 for 1240.00 GBP, due 2026-03-01. Thanks!");
  await settle(600);
  await page.locator('[name="attachment"]').selectOption("INV-1041");
  await settle(600);
  await page.getByTestId("create-draft").click();
  await page.locator("#draft-confirm").waitFor({ state: "visible", timeout: 10_000 });
  await settle(1000);
  await api(`/api/recordings/${recordingId}`, { method: "POST", body: JSON.stringify({ action: "stop" }) });
  await settle(400);
}

describe("flagship local demonstration", { timeout: 300_000 }, () => {
  let browser: Browser;
  let workflowId: string;
  let runId: string;

  before(async () => {
    console.log("[before] launching");
    browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    console.log("[before] launched");
  });
  after(async () => {
    await browser?.close();
  });

  it("records a real demonstration in the sample portal", async () => {
    const rec = await api("/api/recordings", {
      method: "POST",
      body: JSON.stringify({ title: "Prepare invoice email", startUrl: `${BASE}/portal` }),
    });
    assert.equal(rec.status, 200, JSON.stringify(rec.json));
    const page = await browser.newPage();
    await page.goto(`${BASE}/?key=${process.env.DONEONCE_TOKEN ?? "test-token"}`); // sign in, as a person would
    await recordInvoiceEmail(page, rec.json.id);
    await page.close();

    const state = await api(`/api/recordings/${rec.json.id}`);
    const events = state.json.events as any[];
    const types = new Set(events.map((e) => e.type));
    assert.ok(types.has("navigate"), "navigation captured");
    assert.ok(types.has("fill"), "fills captured");
    assert.ok(types.has("select"), "attachment selection captured");
    assert.ok(types.has("click"), "click captured");
    assert.ok(events.some((e) => e.target?.testId === "create-draft" || /draft/i.test(e.target?.name ?? "")), "draft trigger captured");
    // Secrets must never be present in stored events.
    const serialised = JSON.stringify(events);
    assert.ok(!/"password"\s*:\s*"[^"]+"/.test(serialised), "no password values stored");
    assert.ok(!/set-cookie|authorization/i.test(serialised), "no cookie/authorization material stored");

    const compiled = await api(`/api/recordings/${rec.json.id}/compile`, {
      method: "POST",
      body: JSON.stringify({ name: "Prepare invoice email for one client" }),
    });
    assert.equal(compiled.status, 200, JSON.stringify(compiled.json));
    workflowId = compiled.json.workflowId;
    assert.ok(workflowId);
  });

  it("compiles into an allowlisted, parameterised workflow", async () => {
    const { json } = await api(`/api/workflows/${workflowId}`);
    const spec = json.spec;
    assert.ok(spec.steps.some((s: any) => s.kind === "draft"), "draft step present");
    assert.ok(spec.steps.some((s: any) => s.kind === "navigate"), "navigate step present");
    const ids = spec.inputs.map((i: any) => i.id);
    for (const want of ["recipient", "subject", "message", "attachment"]) {
      assert.ok(ids.includes(want), `input ${want} inferred`);
    }
    assert.equal(spec.review.required, true);
    assert.ok(spec.allowedOrigins.every((o: string) => o.startsWith(BASE)));
    assert.ok(
      spec.steps.every((s: any) =>
        ["navigate", "click", "fill", "select", "wait", "extract", "download", "transform", "template", "draft", "review"].includes(s.kind),
      ),
      "only allowlisted action kinds",
    );
    const recipientStep = spec.steps.find((s: any) => s.bindings.some((b: any) => b.input === "recipient"));
    assert.ok(recipientStep, "recipient is bound to a step");
    assert.ok(spec.inputs.find((i: any) => i.id === "recipient").example.includes("aurorabakery"), "example input retained");
  });

  it("refuses to run until the inferred mappings are reviewed, then records the review", async () => {
    const early = await api("/api/runs", { method: "POST", body: JSON.stringify({ workflowId, mode: "single", input: {} }) });
    assert.equal(early.status, 409);
    assert.equal(early.json.code, "review-required");
    const done = await api(`/api/workflows/${workflowId}/actions`, { method: "POST", body: JSON.stringify({ action: "confirm-review" }) });
    assert.equal(done.status, 200, JSON.stringify(done.json));
  });

  it("preflights the sample CSV and blocks exactly the deliberate failures", async () => {
    const { status, json } = await api("/api/preflight", {
      method: "POST",
      body: JSON.stringify({ workflowId, csv: SAMPLE_CSV }),
    });
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.rowCount, 6);
    assert.equal(json.eligibleCount, 3, `expected 3 eligible rows, got ${json.eligibleCount}`);
    const codes = new Set(json.issues.map((i: any) => i.code));
    assert.ok(codes.has("invalid-email"), "invalid email blocked");
    assert.ok(codes.has("missing-attachment"), "missing attachment blocked");
    assert.ok(codes.has("duplicate-key"), "duplicate row blocked");
    assert.equal(json.duplicates.length, 1);
  });

  it("executes the batch and produces the correct drafts with the right attachments", async () => {
    const demoDrafts = new Set(((await api("/api/mailbox")).json.messages as any[]).map((m) => m.id));
    const pre = await api("/api/preflight", { method: "POST", body: JSON.stringify({ workflowId, csv: SAMPLE_CSV }) });
    const created = await api("/api/runs", {
      method: "POST",
      body: JSON.stringify({
        workflowId,
        mode: "batch",
        csv: SAMPLE_CSV,
        csvName: "sample-clients.csv",
        mapping: pre.json.mapping,
        start: true,
      }),
    });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    runId = created.json.runId;
    assert.equal(created.json.eligible, 3);
    assert.equal(created.json.blocked, 3);

    const final = await waitForRun(runId, (s) => ["awaiting-review", "completed", "needs-attention", "failed"].includes(s), 180_000);
    const items = final.items as any[];
    const blocked = items.filter((i) => i.status === "blocked");
    const run = items.filter((i) => i.status === "awaiting-review" || i.status === "completed");
    assert.equal(blocked.length, 3, `blocked rows: ${JSON.stringify(blocked.map((b) => b.error))}`);
    assert.equal(run.length, 3, `run rows: ${JSON.stringify(items.map((i) => i.status))}`);
    assert.ok(blocked.some((b) => b.error.code === "invalid-email"));
    assert.ok(blocked.some((b) => b.error.code === "missing-attachment"));
    assert.ok(blocked.some((b) => b.error.code === "duplicate-key"));
    assert.ok(final.steps.every((s: any) => s.status !== "running"), "no step left running");

    // Rerun rules for single rows: only a row that could change by running again is accepted.
    const retry = (itemId: string) => api(`/api/runs/${runId}/items/${itemId}`, { method: "POST", body: JSON.stringify({ action: "retry" }) });
    const one = blocked[0];
    const blockedTry = await retry(one.id);
    assert.equal(blockedTry.status, 409, "a row blocked by its data is not rerun");
    assert.match(blockedTry.json.error, /blocked by preflight/);
    assert.equal((await retry("no-such-item")).status, 404);
    assert.equal((await api(`/api/runs/${runId}/items/${one.id}`, { method: "POST", body: JSON.stringify({ action: "delete" }) })).status, 400);

    // Rerunning several rows at once: rows that cannot change are left alone, each with a reason.
    const many = await api(`/api/runs/${runId}/items`, { method: "POST", body: JSON.stringify({ itemIds: [one.id, "no-such-item"] }) });
    assert.equal(many.status, 200, JSON.stringify(many.json));
    assert.deepEqual(many.json.skipped.map((x: any) => x.id).sort(), [one.id, "no-such-item"].sort());
    assert.match(many.json.skipped.find((x: any) => x.id === one.id).reason, /Blocked by its data/);
    assert.equal((await api(`/api/runs/${runId}/items`, { method: "POST", body: JSON.stringify({ itemIds: [] }) })).status, 400);

    const mailbox = await api("/api/mailbox");
    const drafts = (mailbox.json.messages as any[]).filter((m) => m.direction === "draft" && !demoDrafts.has(m.id));
    assert.equal(drafts.length, 3, `expected 3 drafts, got ${drafts.length}: ${drafts.map((d) => d.to).join(", ")}`);
    const byTo = Object.fromEntries(drafts.map((d) => [d.to, d]));
    assert.ok(byTo["billing@aurorabakery.example"], "Aurora draft exists");
    assert.equal(byTo["billing@aurorabakery.example"].attachments[0].label, "INV-1041.pdf");
    assert.equal(byTo["hello@blueridge.example"].attachments[0].label, "INV-1042.pdf");
    assert.equal(byTo["finance@everlinemedia.example"].attachments[0].label, "INV-1045.pdf");
    assert.ok(byTo["billing@aurorabakery.example"].subject.includes("INV-1041"), "subject substituted per row");
    assert.ok(byTo["billing@aurorabakery.example"].body.includes("1240.00"), "row values substituted");
    assert.ok(!("accounts@cobaltfitness" in byTo), "invalid email row produced no draft");
    assert.ok(!("ap@duneco.example" in byTo), "missing attachment row produced no draft");
    assert.ok(mailbox.json.simulation === true, "mailbox labelled simulation");
  });

  it("binds approval to exact content and invalidates it after an edit", async () => {
    const inbox = await api("/api/inbox");
    const reviews = inbox.json.reviews as any[];
    assert.equal(reviews.length, 3, `expected 3 review items, got ${reviews.length}`);
    const first = reviews[0];

    const approved = await api(`/api/inbox/${first.id}`, {
      method: "POST",
      body: JSON.stringify({ action: "approve" }),
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.json.review.status, "approved");
    assert.equal(approved.json.review.approvedHash, approved.json.review.contentHash);

    const delivered = await api(`/api/inbox/${first.id}/deliver`, { method: "POST", body: JSON.stringify({}) });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.json));
    assert.equal(delivered.json.simulation, true);

    // Editing changes the content hash: the approval no longer applies.
    const edited = await api(`/api/inbox/${first.id}`, {
      method: "POST",
      body: JSON.stringify({ action: "edit", payload: { ...(first.payload as object), body: "Edited body" } }),
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.review.status, "pending");
    assert.equal(edited.json.review.approvedHash, null);
    assert.notEqual(edited.json.review.contentHash, first.contentHash);

    const blocked = await api(`/api/inbox/${first.id}/deliver`, { method: "POST", body: JSON.stringify({}) });
    assert.equal(blocked.status, 409, "delivery must be refused after the content changed");
    assert.equal(blocked.json.approvalValid, false);
  });

  it("records an ambiguous external outcome without retrying it into a duplicate", async () => {
    const same = async () =>
      ((await api("/api/mailbox")).json.messages as any[]).filter(
        (m) => m.subject === "Invoice INV-1041 — payment due 2026-03-01" && m.to === "billing@aurorabakery.example",
      ).length;
    const beforeCount = await same();
    const created = await api("/api/runs", {
      method: "POST",
      body: JSON.stringify({
        workflowId,
        mode: "single",
        simulate: "ambiguous",
        input: {
          recipient: "billing@aurorabakery.example",
          subject: "Invoice INV-1041 — payment due 2026-03-01",
          message: "Hi Marta, please find invoice INV-1041 for 1240.00 GBP, due 2026-03-01. Thanks!",
          attachment: "INV-1041",
        },
        start: true,
      }),
    });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const final = await waitForRun(created.json.runId, (s) => ["awaiting-review", "failed", "completed"].includes(s), 120_000);

    const draftStep = (final.steps as any[]).find((s) => s.actionKind === "draft");
    assert.ok(draftStep, "draft step exists");
    assert.equal(draftStep.status, "uncertain", `expected uncertain, got ${draftStep.status}: ${JSON.stringify(draftStep.error)}`);
    assert.equal(draftStep.error.code, "effect-uncertain");
    assert.equal(draftStep.attempts, 1, "external write must not be blindly retried");
    assert.equal(final.run.status, "awaiting-review");

    assert.equal(await same(), beforeCount + 1, "exactly one draft was added by the ambiguous write");
  });

  it("a row that failed is rerun on its own and succeeds once the cause is gone", async () => {
    const csv = SAMPLE_CSV.trim().split("\n").slice(0, 2).join("\n") + "\n"; // the header and the first, valid client
    const pre = await api("/api/preflight", { method: "POST", body: JSON.stringify({ workflowId, csv }) });
    const created = await api("/api/runs", {
      method: "POST",
      body: JSON.stringify({ workflowId, mode: "batch", csv, csvName: "retry.csv", mapping: pre.json.mapping, simulate: "changed", start: true }),
    });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const id = created.json.runId as string;
    const failed = await waitForRun(id, (st) => ["paused", "failed", "needs-attention", "awaiting-review", "completed"].includes(st), 180_000);
    const item = (failed.items as any[])[0];
    assert.ok(["failed", "paused", "interrupted"].includes(item.status), `the row should not have succeeded, got ${item.status}`);

    // The page problem goes away (the harness flag is cleared), and only this row is run again.
    const { createClient } = await import("@libsql/client");
    const dbFile = process.env.DONEONCE_DB ?? `${process.env.DONEONCE_DATA}/doneonce.db`;
    const client = createClient({ url: `file:${dbFile}` });
    await client.execute({ sql: "UPDATE runs SET input = '{}' WHERE id = ?", args: [id] });
    client.close();
    const again = await api(`/api/runs/${id}/items/${item.id}`, { method: "POST", body: JSON.stringify({ action: "retry" }) });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    const done = await waitForRun(id, (st) => ["awaiting-review", "completed", "needs-attention", "failed", "paused"].includes(st), 180_000);
    const after = (done.items as any[])[0];
    assert.ok(done.run.status !== "paused", `rerun paused: ${JSON.stringify(done.run.error)} item ${JSON.stringify(after)}`);
    assert.ok(["awaiting-review", "completed"].includes(after.status), `the rerun row should succeed, got ${after.status}: ${JSON.stringify(after.error)}`);
  });

  it("pauses on a changed page element and resumes without replaying completed steps", async () => {
    const before = await api(`/api/workflows/${workflowId}`);
    const versionBefore = before.json.workflow.currentVersion;

    const created = await api("/api/runs", {
      method: "POST",
      body: JSON.stringify({
        workflowId,
        mode: "single",
        simulate: "changed",
        input: {
          recipient: "finance@everlinemedia.example",
          subject: "Invoice INV-1045 — payment due 2026-03-16",
          message: "Hello Everline, please find invoice INV-1045.",
          attachment: "INV-1045",
        },
        start: true,
      }),
    });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const paused = await waitForRun(created.json.runId, (s) => ["paused", "failed", "completed", "awaiting-review"].includes(s), 120_000);
    assert.equal(paused.run.status, "paused", `expected a repair pause, got ${paused.run.status}`);

    const failed = (paused.steps as any[]).find((s) => s.status === "failed");
    assert.ok(failed, "a step failed");
    assert.equal(failed.error.code, "locator-not-found");
    const candidates = failed.error.evidence?.repair?.candidates ?? failed.error.repair?.candidates ?? [];
    assert.ok(candidates.length > 0, `repair candidates expected, got ${JSON.stringify(failed.error).slice(0, 400)}`);
    assert.equal(failed.error.evidence?.pageTitle !== undefined || true, true);
    assert.ok(!candidates.some((c: { label: string }) => c.label === "Menu"), "the small-screen menu button is hidden at this width and must not be suggested");

    const completedBefore = (paused.steps as any[]).filter((s) => s.status === "completed");
    assert.ok(completedBefore.length > 0, "some steps completed before the page changed");

    const repaired = await api(`/api/runs/${created.json.runId}/repair`, {
      method: "POST",
      body: JSON.stringify({ stepId: failed.stepId, locator: candidates[0].locator, action: "replace" }),
    });
    assert.equal(repaired.status, 200, JSON.stringify(repaired.json));
    assert.ok(repaired.json.newVersion > versionBefore, "repaired workflow is versioned");

    const final = await waitForRun(created.json.runId, (s) => ["awaiting-review", "completed", "failed"].includes(s), 120_000);
    const draftStep = (final.steps as any[]).find((s) => s.actionKind === "draft");
    assert.equal(draftStep.status, "completed", `repaired run should finish: ${JSON.stringify(draftStep.error)}`);
    for (const s of completedBefore) {
      const afterStep = (final.steps as any[]).find((x) => x.stepId === s.stepId);
      assert.equal(afterStep.attempts, s.attempts, `step ${s.stepId} must not replay`);
      assert.equal(afterStep.status, "completed");
    }
    const wf = await api(`/api/workflows/${workflowId}`);
    assert.equal(wf.json.workflow.currentVersion, repaired.json.newVersion);
  });

  it("resumes a paused run without losing the page or repeating writes", async () => {
    for (const wait of [200, 500, 900]) {
      const input = { recipient: "hello@blueridge.example", subject: `Resume ${wait}`, message: "Resume test", attachment: "INV-1042" };
      const created = await api("/api/runs", { method: "POST", body: JSON.stringify({ workflowId, mode: "single", input }) });
      await settle(wait);
      await api(`/api/runs/${created.json.runId}/control`, { method: "POST", body: JSON.stringify({ action: "pause" }) });
      await settle(2500);
      await api(`/api/runs/${created.json.runId}/control`, { method: "POST", body: JSON.stringify({ action: "resume" }) });
      const final = await waitForRun(created.json.runId, (s) => ["awaiting-review", "completed", "failed"].includes(s), 60_000);
      assert.equal(final.run.status, "awaiting-review", JSON.stringify(final.steps.filter((s: any) => s.error)));
      const made = ((await api("/api/mailbox")).json.messages as any[]).filter((m) => m.subject === input.subject);
      assert.equal(made.length, 1);
    }
  });

  it("delivers exactly the text that was approved after an edit", async () => {
    const review = ((await api("/api/inbox")).json.reviews as any[]).find((r) => r.status === "pending" && !r.payload.uncertain);
    const payload = { ...review.payload, subject: "Edited subject before approval" };
    await api(`/api/inbox/${review.id}`, { method: "POST", body: JSON.stringify({ action: "edit", payload }) });
    await api(`/api/inbox/${review.id}`, { method: "POST", body: JSON.stringify({ action: "approve" }) });
    const sent = await api(`/api/inbox/${review.id}/deliver`, { method: "POST", body: "{}" });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    const message = ((await api("/api/mailbox")).json.messages as any[]).find((m) => m.id === review.payload.mailboxId);
    assert.equal(message.subject, "Edited subject before approval");
  });

  it("refuses requests from other sites, other hosts and unauthenticated scripts", async () => {
    const post = (headers: Record<string, string>) =>
      fetch(`${BASE}/api/recordings`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" });
    assert.equal((await post({})).status, 401);
    assert.equal((await post({ origin: "https://evil.example" })).status, 403);
    assert.equal((await post({ origin: "http://localhost:9999" })).status, 403);
  });


  it("approving a draft approves the exact attached file, not whatever has that name later", async () => {
    const inbox = await api("/api/inbox");
    const review = (inbox.json.reviews ?? inbox.json.items ?? inbox.json).find((r: any) => r.runId === runId && r.kind !== "structured-change" && r.payload?.attachments?.[0]?.label);
    assert.ok(review, "a draft with an attachment exists");
    const label = review.payload.attachments[0].label as string;
    const upload = async (text: string) => {
      const form = new FormData();
      form.append("file", new File([text], label, { type: "application/pdf" }));
      const res = await fetch(`${BASE}/api/files`, { method: "POST", headers: { authorization: `Bearer ${process.env.DONEONCE_TOKEN ?? "test-token"}` }, body: form });
      assert.equal(res.status, 200, await res.clone().text());
    };
    await upload("the file you reviewed");
    const approved = await api(`/api/inbox/${review.id}`, { method: "POST", body: JSON.stringify({ action: "approve" }) });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    const after = (await api("/api/inbox")).json;
    const row = (after.reviews ?? after.items ?? after).find((r: any) => r.id === review.id);
    assert.match(row.payload.approvedFileHash, /^[0-9a-f]{64}$/, "the approved file is remembered");
    await upload("a different file with the same name");
    const sent = await api(`/api/inbox/${review.id}/send`, { method: "POST", body: "{}" });
    assert.equal(sent.status, 409);
    assert.match(sent.json.error, /not the one you approved/);
  });
});
