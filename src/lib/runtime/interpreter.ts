import { createWriteStream, existsSync, rmSync } from "node:fs";
import { basename, extname } from "node:path";
import { blockedDownload, maxDownloadBytes } from "@/lib/runtime/downloads";
import type { Frame, Locator, Page } from "playwright";
import type { WorkflowSpec, WorkflowStep, Locator as SpecLocator } from "@/lib/workflow/schema";
import { userFile } from "@/lib/files";
import { resolveBindings, substituteSafe, type Transform } from "@/lib/runtime/template";

/**
 * Allowlisted action interpreter.
 *
 * Only the action kinds declared in the workflow schema can be executed.
 * There is no path from recorded content or model output to arbitrary code:
 * every branch below matches on a literal action kind.
 */

export interface StepErrorShape {
  code: string;
  message: string;
  hint?: string;
  evidence?: Record<string, unknown>;
  repair?: { candidates: { label: string; locator: SpecLocator }[] };
}

export class StepError extends Error {
  code: string;
  hint?: string;
  evidence?: Record<string, unknown>;
  repair?: StepErrorShape["repair"];
  constructor(shape: StepErrorShape) {
    super(shape.message);
    this.name = "StepError";
    this.code = shape.code;
    this.hint = shape.hint;
    this.evidence = shape.evidence;
    this.repair = shape.repair;
  }
  toShape(): StepErrorShape {
    return { code: this.code, message: this.message, hint: this.hint, evidence: this.evidence, repair: this.repair };
  }
}

export interface StepOutcome {
  status: "completed" | "failed";
  output?: Record<string, unknown>;
  evidence?: Record<string, unknown>;
  error?: StepErrorShape;
}

/** Guard: the runner may only ever open origins the workflow allowlists. */
export function assertOrigin(url: string, allowed: string[]): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new StepError({ code: "invalid-url", message: `"${url}" is not a valid URL.`, hint: "Check the navigate step's target." });
  }
  const web = (u: URL) => u.protocol === "http:" || u.protocol === "https:";
  const ok = web(parsed) && allowed.some((prefix) => {
    try {
      const p = new URL(prefix);
      const base = p.pathname.replace(/\/$/, "");
      return web(p) && parsed.origin === p.origin && (parsed.pathname === base || parsed.pathname.startsWith(`${base}/`));
    } catch {
      return false;
    }
  });
  if (!ok) {
    throw new StepError({
      code: "origin-not-allowed",
      message: `Refusing to open ${parsed.origin}${parsed.pathname}. This workflow only allows: ${allowed.join(", ")}.`,
      hint: "Add the origin in step configuration if you intentionally want the workflow to reach it.",
    });
  }
  return parsed.toString();
}

export function buildLocator(page: Page | Frame, l: SpecLocator): Locator {
  switch (l.strategy) {
    case "role": {
      const [role, name] = l.value.includes("=") ? [l.value.slice(0, l.value.indexOf("=")), l.value.slice(l.value.indexOf("=") + 1)] : [l.value, undefined];
      return page.getByRole(role as Parameters<Frame["getByRole"]>[0], name ? { name, exact: false } : undefined);
    }
    case "testid":
      return page.getByTestId(l.value);
    case "label":
      return page.getByLabel(l.value, { exact: false });
    case "text":
      return page.getByText(l.value, { exact: false });
    case "url":
      return page.locator(`[href="${l.value}"]`);
    case "css":
    default:
      return page.locator(l.value);
  }
}

/** Untrusted page content, captured only to explain a failure to the user. */
export async function captureEvidence(page: Page): Promise<Record<string, unknown>> {
  const title = await page.title().catch(() => "");
  const url = page.url();
  const items = await page
    .evaluate(() => {
      const sel = "button, a, input, select, textarea, [role=button], [role=link]";
      return Array.from(document.querySelectorAll(sel))
        // Only what a person can see: a hidden control is never a useful repair suggestion.
        .filter((el) => el.checkVisibility({ visibilityProperty: true }))
        .slice(0, 80)
        .map((el) => {
          const e = el as HTMLElement;
          return {
            tag: el.tagName.toLowerCase(),
            text: (e.textContent || "").trim().slice(0, 70),
            label: e.getAttribute("aria-label") || "",
            testid: e.getAttribute("data-testid") || "",
            name: e.getAttribute("name") || "",
            type: e.getAttribute("type") || "",
            href: e.getAttribute("href") || "",
          };
        })
        .filter((x) => x.text || x.label || x.testid || x.name);
    })
    .catch(() => [] as unknown[]);
  return { pageTitle: title, pageUrl: url, interactive: items };
}

function tokens(v: string): string[] {
  return v.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
}

/** Suggest a repaired locator from what is actually on the page right now. */
export async function suggestRepair(page: Page, target: SpecLocator, kind?: string): Promise<{ candidates: { label: string; locator: SpecLocator }[] }> {
  const evidence = (await captureEvidence(page)) as { interactive: { text: string; label: string; testid: string; name: string; tag: string; href: string }[] };
  const want = tokens(target.value);
  const scored = evidence.interactive
    .map((item) => {
      const hay = `${item.text} ${item.label} ${item.testid} ${item.name}`.toLowerCase();
      const score = want.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
      return { item, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  // A renamed button shares no words with the old one. Offer the buttons that
  // are on the page now; the user decides, nothing is replaced automatically.
  if (!scored.length && (kind === "click" || kind === "draft")) {
    scored.push(...evidence.interactive.filter((item) => item.tag === "button").slice(0, 4).map((item) => ({ item, score: 0 })));
  }

  const candidates = scored.map(({ item }) => {
    const locator: SpecLocator = item.testid
      ? { strategy: "testid", value: item.testid, weight: 90, rationale: "present on the page now" }
      : item.text
        ? { strategy: "text", value: item.text.slice(0, 60), weight: 70, rationale: "present on the page now" }
        : { strategy: "css", value: `${item.tag}[name="${item.name}"]`, weight: 40, rationale: "present on the page now" };
    return { label: item.text || item.label || item.name || item.testid, locator };
  });
  return { candidates };
}

/**
 * The page itself, then frames inside it that come from the same site. A frame
 * from another site (an embedded payment form, an ad) is never searched or clicked.
 */
function scopes(page: Page): (Page | Frame)[] {
  let origin = "";
  try {
    origin = new URL(page.url()).origin;
  } catch {
    return [page];
  }
  const sameSite = (f: Frame): boolean => {
    const url = f.url();
    if (url.startsWith("about:")) return true; // inline and blank frames belong to their parent
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  };
  // A frame counts only if it and every frame above it is from the same site.
  const inside = page.frames().filter((f) => {
    if (f === page.mainFrame()) return false;
    for (let at: Frame | null = f; at && at !== page.mainFrame(); at = at.parentFrame()) if (!sameSite(at)) return false;
    return true;
  });
  return [page, ...inside];
}

/**
 * Find the first locator that matches. Pages fill in after they load, so when
 * nothing matches yet this keeps looking for a few seconds (3 by default for
 * visible controls) before giving up.
 */
async function firstMatch(page: Page, locators: SpecLocator[], opts: { visible?: boolean; waitMs?: number } = {}): Promise<{ locator: Locator; used: SpecLocator } | null> {
  const ordered = [...locators].sort((a, b) => b.weight - a.weight);
  const until = Date.now() + (opts.waitMs ?? (opts.visible ? 3000 : 0));
  for (;;) {
    for (const l of ordered) {
      if (l.strategy === "url") continue;
      for (const scope of scopes(page)) {
        const loc = buildLocator(scope, l);
        try {
          const count = await loc.count();
          if (!count) continue;
          if (opts.visible) {
            for (let i = 0; i < Math.min(count, 3); i++) {
              if (await loc.nth(i).isVisible().catch(() => false)) return { locator: loc.nth(i), used: l };
            }
            continue;
          }
          return { locator: loc.first(), used: l };
        } catch {
          continue;
        }
      }
    }
    if (Date.now() >= until || page.isClosed()) return null;
    await page.waitForTimeout(200).catch(() => {});
  }
}

async function expectCondition(page: Page, expected: { kind: string; value: string }): Promise<void> {
  if (expected.kind === "none" || !expected.value) return;
  try {
    if (expected.kind === "url-contains") {
      await page.waitForURL((u) => u.href.includes(expected.value), { timeout: 5000 });
      return;
    }
    if (expected.kind === "visible-text") {
      await page.getByText(expected.value, { exact: false }).first().waitFor({ state: "visible", timeout: 5000 });
      return;
    }
    if (expected.kind === "element-count") {
      const n = await page.locator(expected.value).count();
      if (n < 1) throw new Error(`no element matches ${expected.value}`);
      return;
    }
    if (expected.kind === "value") return; // verified by select/fill itself
  } catch (err) {
    throw new StepError({
      code: "expected-result-missing",
      message: `The action ran, but the expected result "${expected.value}" (${expected.kind}) never appeared.`,
      hint: "Check whether the page changed, or update the expected result in step configuration.",
      evidence: { ...(await captureEvidence(page)), cause: String(err) },
    });
  }
}

export interface ExecContext {
  page: Page;
  spec: WorkflowSpec;
  inputs: Record<string, unknown>;
  runDir: string;
  /** Demo-harness flag: open portal pages in a simulated failure mode. */
  simulate?: string;
}

/** Append the portal simulation flag without disturbing existing queries. */
export function withSim(url: string, sim?: string): string {
  if (!sim) return url;
  try {
    const u = new URL(url);
    if (!u.pathname.startsWith("/portal")) return url;
    u.searchParams.set("sim", sim);
    return u.toString();
  } catch {
    return url;
  }
}

export interface ExecResult {
  output: Record<string, unknown>;
  evidence: Record<string, unknown>;
}

function boundValue(step: WorkflowStep, inputs: Record<string, unknown>): { value: string; missing: string[] } {
  const { values, missing } = resolveBindings(step.bindings, inputs);
  // Bindings are usually a single template like "{{recipient}}".
  const raw = step.bindings[0]?.value;
  if (raw && raw.includes("{{")) {
    const sub = substituteSafe(raw, values);
    return { value: sub.text, missing: [...missing, ...sub.missing] };
  }
  const first = Object.values(values)[0];
  return { value: first ?? "", missing };
}

function bindLocators(step: WorkflowStep, inputs: Record<string, unknown>) {
  let dynamic = false;
  let value = "";
  const locators = step.locators.map((l) => {
    if (!l.value.includes("{{")) return l;
    dynamic = true;
    const filled = l.value.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, key: string) => {
      value = String((Object.hasOwn(inputs, key) ? inputs[key] : "") ?? "").trim();
      if (!value) throw new StepError({ code: "missing-input", message: `No value provided for ${key}.`, hint: "Provide it in run setup or CSV mapping." });
      return value.replace(/["\\]/g, "\\$&");
    });
    return { ...l, value: filled };
  });
  return { locators, dynamic, value };
}

/** Pages that stopped answering. Closing takes a moment, so this is how the runner knows at once. */
export const abandoned = new WeakSet<Page>();

/** A page stuck in a loop never answers. Give up instead of waiting for ever. */
async function deadline<T>(page: Page, ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new StepError({ code: "page-not-responding", message: "The page stopped responding.", hint: "Check the site, then try again." }));
      abandoned.add(page);
      void page.close().catch(() => {});
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the step will actually touch, read from the page. A workflow's own names
 * and first-choice locators can say one thing while a fallback does another.
 */
function describeElement(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const e = el as HTMLInputElement;
    const field = ["INPUT", "SELECT", "TEXTAREA"].includes(e.tagName) && !["submit", "button", "image"].includes(e.type);
    const words = field ? e.getAttribute("aria-label") || e.labels?.[0]?.textContent || e.name || e.placeholder : e.innerText || e.value || e.getAttribute("aria-label") || e.title;
    const link = e.getAttribute("href");
    return `${e.tagName.toLowerCase()} "${(words || "").replace(/\s+/g, " ").trim().slice(0, 80)}"${link ? ` → ${link.slice(0, 120)}` : ""}`;
  });
}

export function describeTarget(page: Page, step: WorkflowStep, inputs: Record<string, unknown>): Promise<string> {
  const work = async () => {
    const { locators } = bindLocators(step, inputs);
    const match = await firstMatch(page, locators, { visible: step.kind !== "upload" });
    if (!match) {
      const repair = await suggestRepair(page, step.locators[0] ?? { strategy: "text", value: step.label, weight: 50 }, step.kind);
      throw new StepError({
        code: "locator-not-found",
        message: `Could not find "${step.label}" on ${new URL(page.url()).pathname}.`,
        hint: "The page may have changed. Open the step and update its target.",
        evidence: await captureEvidence(page),
        repair,
      });
    }
    const first = await describeElement(match.locator);
    if (step.kind !== "drag") return first;
    const drop = await firstMatch(page, step.dropTarget ?? [], { visible: true });
    return `${first} onto ${drop ? await describeElement(drop.locator) : "(drop target not found)"}`;
  };
  return deadline(page, step.timeoutMs + 10_000, work());
}

/** A slow download is not a stuck page, so it gets much longer. */
export const stepDeadline = (step: WorkflowStep) => (step.kind === "download" ? 600_000 : step.timeoutMs * 2 + 10_000);

export function executeStep(step: WorkflowStep, ctx: ExecContext): Promise<ExecResult> {
  return deadline(ctx.page, stepDeadline(step), runStep(step, ctx));
}

/**
 * Reads a table or list from the page as data. Built with `new Function` so no build
 * tool can rewrite it before the browser runs it.
 */
const READ_SHAPE = new Function("el", `
              var clean = function (t) { return (t || "").replace(/\\s+/g, " ").trim().slice(0, 500); };
              if (el instanceof HTMLTableElement) {
                var rows = Array.from(el.rows).map(function (r) { return Array.from(r.cells).map(function (c) { return clean(c.textContent); }); });
                var head = el.tHead && el.tHead.rows[0] ? Array.from(el.tHead.rows[0].cells).map(function (c) { return clean(c.textContent); }) : null;
                var headers = head || rows[0] || [];
                var body = head ? rows.slice(el.tHead.rows.length) : rows.slice(1);
                return {
                  headers: headers,
                  rows: body.slice(0, 200).map(function (r) {
                    var o = {};
                    headers.forEach(function (h, i) { o[h || "column " + (i + 1)] = r[i] || ""; });
                    return o;
                  }),
                  total: body.length,
                };
              }
              if (el instanceof HTMLUListElement || el instanceof HTMLOListElement) {
                var items = Array.from(el.children).map(function (c) { return clean(c.textContent); });
                return { items: items.slice(0, 200), total: items.length };
              }
              return null;
            `) as (el: Element) => ({ total: number } & Record<string, unknown>) | null;

/**
 * Things a page does on its own while a step runs: pop-up windows and dialogs.
 * Dohoro works in one tab. A pop-up is closed (it could be on another site, and
 * nothing should act in a window you never reviewed). A confirm or prompt is
 * cancelled, never answered on your behalf, and the step is reported as not done.
 * A plain alert is only acknowledged and noted in the evidence.
 */
interface PageEvents {
  alerts: string[];
  questions: string[];
  popups: string[];
}
const watched = new WeakMap<Page, PageEvents>();

function watch(page: Page): PageEvents {
  let events = watched.get(page);
  if (events) return events;
  const seen: PageEvents = { alerts: [], questions: [], popups: [] };
  watched.set(page, seen);
  page.on("dialog", (dialog) => {
    const text = dialog.message().slice(0, 200);
    if (dialog.type() === "alert") {
      seen.alerts.push(text);
      void dialog.accept().catch(() => {});
    } else {
      seen.questions.push(text);
      void dialog.dismiss().catch(() => {});
    }
  });
  page.on("popup", (popup) => {
    seen.popups.push(popup.url().slice(0, 200));
    void popup.close().catch(() => {});
  });
  return (events = seen);
}

async function runStep(step: WorkflowStep, ctx: ExecContext): Promise<ExecResult> {
  const events = watch(ctx.page);
  events.alerts.length = events.questions.length = events.popups.length = 0;
  let result: ExecResult;
  // Never act on a page that is already somewhere this workflow does not allow.
  if (step.kind !== "navigate") await assertStillOnAllowedSite(ctx);
  try {
    result = await runStepInner(step, ctx);
  } catch (err) {
    if (!(err instanceof StepError && err.code === "left-allowed-site")) await assertStillOnAllowedSite(ctx);
    // A page that wants proof of being human is not a broken workflow. Say so.
    if (err instanceof StepError && (err.code === "locator-not-found" || err.code === "ambiguous-target") && (await humanCheckShown(ctx.page))) {
      throw new StepError({
        code: "human-check",
        message: `The page is asking you to prove you are a person (a captcha or similar), so "${step.label}" could not continue.`,
        hint: "Dohoro never tries to get past these. Open the page yourself, complete the check, then resume the run.",
        evidence: err.evidence,
      });
    }
    throw err;
  }
  await assertStillOnAllowedSite(ctx);
  // Give a pop-up or dialog started by the last action a moment to show up.
  if (step.kind === "click" || step.kind === "press" || step.kind === "select") await ctx.page.waitForTimeout(150);
  if (events.questions.length) {
    throw new StepError({
      code: "unexpected-dialog",
      message: `The page asked "${events.questions[0]}" and Dohoro cancelled it, so "${step.label}" was not completed.`,
      hint: "Dohoro never answers a page's confirmation for you. Do this step yourself, or choose a different control.",
    });
  }
  if (events.popups.length) {
    throw new StepError({
      code: "popup-closed",
      message: `"${step.label}" tried to open a new window and Dohoro closed it.`,
      hint: "Dohoro works in one tab. Use a link that opens in the same tab, or do this step yourself.",
    });
  }
  if (events.alerts.length) result.evidence = { ...result.evidence, alerts: [...events.alerts] };
  return result;
}

const CHALLENGE_FRAME = /recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile|arkoselabs|funcaptcha/i;
const CHALLENGE_TEXT = /verify (that )?you(?:'|’)?re (a )?(human|not a robot)|are you a robot|i(?:'|’)?m not a robot|complete the captcha|security check to continue|checking if the site connection is secure/i;

/** True when the page shows a captcha or a "prove you are human" screen. */
async function humanCheckShown(page: Page): Promise<boolean> {
  try {
    if (page.frames().some((f) => CHALLENGE_FRAME.test(f.url()))) return true;
    const text = await page.locator("body").innerText({ timeout: 1500 });
    return CHALLENGE_TEXT.test(text.slice(0, 20000));
  } catch {
    return false;
  }
}

/**
 * A click can take the page to another site. If that site was never allowed, stop
 * here and blank the tab, so nothing later reads or types into it.
 */
async function assertStillOnAllowedSite(ctx: ExecContext) {
  let now: URL;
  try {
    now = new URL(ctx.page.url());
  } catch {
    return;
  }
  if (now.protocol !== "http:" && now.protocol !== "https:") return;
  const allowed = ctx.spec.allowedOrigins.flatMap((o) => {
    try {
      return [new URL(o).origin];
    } catch {
      return [];
    }
  });
  if (allowed.includes(now.origin)) return;
  await ctx.page.goto("about:blank").catch(() => {});
  throw new StepError({
    code: "left-allowed-site",
    message: `The page moved to ${now.origin}, which this workflow does not allow, so Dohoro stopped.`,
    hint: "If this is expected (for example a sign-in page), add that site to the workflow's allowed sites.",
  });
}

async function runStepInner(step: WorkflowStep, ctx: ExecContext): Promise<ExecResult> {
  const { page, spec, inputs } = ctx;
  const evidence: Record<string, unknown> = { stepId: step.id, kind: step.kind };

  switch (step.kind) {
    case "navigate": {
      const target = step.locators.find((l) => l.strategy === "url") ?? step.locators[0];
      if (!target) throw new StepError({ code: "no-target", message: "This navigate step has no target URL.", hint: "Open the step and set a target." });
      const url = withSim(assertOrigin(target.value, spec.allowedOrigins), ctx.simulate);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: step.timeoutMs });
      await expectCondition(page, step.expected);
      return { output: { url: page.url() }, evidence: { ...evidence, opened: page.url() } };
    }

    case "press": {
      const match = await firstMatch(page, step.locators, { visible: true });
      if (!match) throw new StepError({ code: "locator-not-found", message: `Could not find the field for "${step.label}".`, evidence: await captureEvidence(page) });
      await match.locator.press("Enter", { timeout: step.timeoutMs });
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
      await expectCondition(page, step.expected);
      return { output: { pressed: "Enter" }, evidence: { ...evidence, locator: match.used } };
    }

    case "drag": {
      const source = await firstMatch(page, step.locators, { visible: true });
      if (!source) throw new StepError({ code: "locator-not-found", message: `Could not find the item to drag for "${step.label}".`, evidence: await captureEvidence(page) });
      const drop = await firstMatch(page, step.dropTarget ?? [], { visible: true });
      if (!drop) throw new StepError({ code: "locator-not-found", message: `Could not find where to drop it for "${step.label}".`, evidence: await captureEvidence(page) });
      await source.locator.dragTo(drop.locator, { timeout: step.timeoutMs });
      await expectCondition(page, step.expected);
      return { output: { dragged: true }, evidence: { ...evidence, locator: source.used, dropTarget: drop.used } };
    }

    case "upload": {
      const { value, missing } = boundValue(step, inputs);
      if (missing.length) throw new StepError({ code: "missing-input", message: `No file chosen for ${missing.join(", ")}.` });
      const file = userFile(value);
      if (!file) throw new StepError({ code: "missing-attachment", message: `"${value}" is not in your Dohoro Files.`, hint: "Upload it on the Email page, then use its exact name." });
      const match = await firstMatch(page, step.locators, { waitMs: 3000 });
      if (!match) throw new StepError({ code: "locator-not-found", message: `Could not find the file field for "${step.label}".`, evidence: await captureEvidence(page) });
      await match.locator.setInputFiles(file, { timeout: step.timeoutMs });
      return { output: { file: value }, evidence: { ...evidence, file: value } };
    }

    case "click":
    case "draft": {
      const bound = bindLocators(step, inputs);
      if (bound.dynamic) {
        // A link chosen by row data must exist and must be the only one.
        const target = buildLocator(page, bound.locators[0]!);
        await target.first().waitFor({ state: "visible", timeout: Math.min(step.timeoutMs, 5000) }).catch(() => undefined);
        if ((await target.count()) > 1) {
          throw new StepError({
            code: "ambiguous-target",
            message: `More than one link matches "${bound.value}". Refusing to guess which record to open.`,
            hint: "Use a value that identifies exactly one record.",
            evidence: await captureEvidence(page),
          });
        }
      }
      const match = await firstMatch(page, bound.locators, { visible: true });
      if (!match) {
        const repair = await suggestRepair(page, step.locators[0] ?? { strategy: "text", value: step.label, weight: 50 }, step.kind);
        throw new StepError({
          code: "locator-not-found",
          message: `Could not find "${step.label}" on ${new URL(page.url()).pathname}.`,
          hint: repair.candidates.length
            ? `The page still has similar controls: ${repair.candidates.map((c) => c.label).slice(0, 3).join(" | ")}. Confirm one to repair this step.`
            : "The page may have changed. Open the step and update its target.",
          evidence: await captureEvidence(page),
          repair,
        });
      }
      const href = bound.dynamic ? await match.locator.getAttribute("href") : null;
      // A link that opens a new tab opens in this tab instead. The origin check below still applies.
      await match.locator.evaluate((el) => {
        const a = el.closest("a");
        if (a && a.target === "_blank") a.target = "_self";
      }).catch(() => {});
      await match.locator.click({ timeout: step.timeoutMs });
      if (href) {
        const url = assertOrigin(new URL(href, page.url()).toString(), spec.allowedOrigins);
        await page.waitForURL(url, { timeout: step.timeoutMs });
        if (ctx.simulate) await page.goto(withSim(url, ctx.simulate), { waitUntil: "domcontentloaded" });
      }
      await expectCondition(page, step.expected);
      return { output: { clicked: match.used.value, url: page.url() }, evidence: { ...evidence, locator: match.used } };
    }

    case "fill": {
      const { value, missing } = boundValue(step, inputs);
      if (missing.length) {
        throw new StepError({
          code: "missing-input",
          message: `No value provided for ${missing.join(", ")}.`,
          hint: "Provide the value in run setup, or map it to a CSV column.",
        });
      }
      const match = await firstMatch(page, step.locators, { visible: true });
      if (!match) {
        const repair = await suggestRepair(page, step.locators[0] ?? { strategy: "label", value: step.label, weight: 50 }, step.kind);
        throw new StepError({
          code: "locator-not-found",
          message: `Could not find the field for "${step.label}" on ${new URL(page.url()).pathname}.`,
          hint: repair.candidates.length ? `Similar fields found: ${repair.candidates.map((c) => c.label).slice(0, 3).join(" | ")}.` : "The form may have changed.",
          evidence: await captureEvidence(page),
          repair,
        });
      }
      await match.locator.fill(value, { timeout: step.timeoutMs });
      await expectCondition(page, step.expected);
      return { output: { filled: match.used.value, length: value.length }, evidence: { ...evidence, locator: match.used, valueLength: value.length } };
    }

    case "select": {
      const { value, missing } = boundValue(step, inputs);
      if (missing.length) {
        throw new StepError({ code: "missing-input", message: `No value provided for ${missing.join(", ")}.`, hint: "Provide it in run setup or CSV mapping." });
      }
      const match = await firstMatch(page, step.locators, { visible: true });
      if (!match) {
        throw new StepError({
          code: "locator-not-found",
          message: `Could not find the selector for "${step.label}".`,
          hint: "The page may have changed; update the step's target.",
          evidence: await captureEvidence(page),
        });
      }
      try {
        await match.locator.selectOption({ value }, { timeout: step.timeoutMs });
      } catch {
        try {
          await match.locator.selectOption({ label: value }, { timeout: step.timeoutMs });
        } catch (err) {
          const options = await match.locator.locator("option").allTextContents().catch(() => []);
          throw new StepError({
            code: "option-not-available",
            message: `"${value}" is not an option in "${step.label}".`,
            hint: options.length ? `Available options: ${options.slice(0, 8).join(", ")}` : "Check the value supplied for this field.",
            evidence: { ...evidence, availableOptions: options },
          });
        }
      }
      await expectCondition(page, step.expected);
      return { output: { selected: value }, evidence: { ...evidence, selected: value } };
    }

    case "wait": {
      const target = step.locators[0];
      if (target) await buildLocator(page, target).first().waitFor({ state: "visible", timeout: step.timeoutMs });
      else await page.waitForTimeout(Math.min(step.timeoutMs, 2000));
      return { output: { waited: true }, evidence };
    }

    case "extract": {
      const match = await firstMatch(page, step.locators, { waitMs: 3000 });
      const text = match ? ((await match.locator.first().innerText().catch(() => "")) || "").trim() : "";
      // A table or list comes back as data, not one block of text. At most 200 rows.
      const shape = match
        ? await match.locator
            .first()
            .evaluate(READ_SHAPE)
            .then((v) => v as ({ total: number } & Record<string, unknown>) | null)
            .catch(() => null)
        : null;
      return { output: shape ? { text, ...shape } : { text }, evidence: { ...evidence, length: text.length, ...(shape ? { rows: shape.total } : {}) } };
    }

    case "download": {
      const match = await firstMatch(page, step.locators, { visible: true });
      if (!match) throw new StepError({ code: "locator-not-found", message: `Could not find the download control for "${step.label}".`, evidence: await captureEvidence(page) });
      const [download] = await Promise.all([page.waitForEvent("download", { timeout: step.timeoutMs }), match.locator.click()]);
      const name = basename(download.suggestedFilename().replaceAll("\\", "/")) || "download";
      // Another row's file may have the same name; neither replaces the other.
      let path = `${ctx.runDir}/${name}`;
      for (let n = 2; existsSync(path); n++) path = `${ctx.runDir}/${name.slice(0, name.length - extname(name).length)} (${n})${extname(name)}`;
      const blocked = blockedDownload(name);
      if (blocked) {
        await download.cancel().catch(() => {});
        throw new StepError({ code: "download-blocked", message: `The file "${name}" was not saved. ${blocked}`, hint: "If you trust this file, download it yourself in your own browser." });
      }
      const limit = maxDownloadBytes();
      const stream = await download.createReadStream();
      if (!stream) throw new StepError({ code: "download-failed", message: `The download "${name}" did not finish.`, hint: "Try the run again." });
      let size = 0;
      const tooBig = await new Promise<boolean>((resolve, reject) => {
        const out = createWriteStream(path);
        stream.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) {
            stream.destroy();
            out.destroy();
            resolve(true);
          }
        });
        stream.on("error", reject);
        out.on("error", reject);
        out.on("finish", () => resolve(false));
        stream.pipe(out);
      }).catch((err) => {
        rmSync(path, { force: true });
        throw new StepError({ code: "download-failed", message: `The download "${name}" did not finish. ${String(err?.message ?? err).split("\n")[0]}`, hint: "Try the run again." });
      });
      if (tooBig) {
        rmSync(path, { force: true });
        await download.cancel().catch(() => {});
        throw new StepError({ code: "download-too-big", message: `The file "${name}" is larger than the ${Math.round(limit / 1024 / 1024)} MB limit and was not kept.`, hint: "Raise the limit with DONEONCE_MAX_DOWNLOAD_MB if you trust this site." });
      }
      return { output: { file: name, path }, evidence: { ...evidence, file: name } };
    }

    case "transform": {
      const { value } = boundValue(step, inputs);
      return { output: { value }, evidence };
    }

    case "template": {
      const tpl = step.bindings[0]?.value ?? "";
      const { text, missing } = substituteSafe(tpl, inputs as Record<string, string>);
      if (missing.length) throw new StepError({ code: "missing-input", message: `Template needs ${missing.join(", ")}.`, hint: "Map these inputs to CSV columns." });
      return { output: { text }, evidence };
    }

    case "review":
      return { output: { reviewRequired: true }, evidence };

    default: {
      const kind: string = step.kind;
      throw new StepError({ code: "unsupported-action", message: `Action "${kind}" is not in the allowlist.`, hint: "Only declared action types can run." });
    }
  }
}
