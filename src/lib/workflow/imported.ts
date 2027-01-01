import type { WorkflowSpec } from "@/lib/workflow/schema";

/**
 * An imported workflow was written by someone else, and it will run in a browser
 * that is signed in as you. So it gets less trust than one you taught yourself.
 */

const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])$/;

function webUrl(value: string): URL | null {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** Only our own sample portal, on our own port. Another local service is not a sample. */
function moveSamplePortalHere(spec: WorkflowSpec, ownPort: string): WorkflowSpec {
  const own = `http://127.0.0.1:${ownPort}`;
  const urls = spec.steps.filter((s) => s.kind === "navigate").map((s) => webUrl(s.locators.find((l) => l.strategy === "url")?.value ?? ""));
  const origins = spec.allowedOrigins.map(webUrl);
  const portalOnly = urls.length > 0 && urls.every((u) => u && LOCAL.test(u.hostname) && (u.pathname === "/portal" || u.pathname.startsWith("/portal/")));
  if (!portalOnly || !origins.every((u) => u && LOCAL.test(u.hostname))) return spec;
  const move = (v: string) => v.replace(/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/, own);
  return {
    ...spec,
    allowedOrigins: [...new Set(spec.allowedOrigins.map(move))],
    steps: spec.steps.map((s) => (s.kind === "navigate" ? { ...s, locators: s.locators.map((l) => (l.strategy === "url" ? { ...l, value: move(l.value) } : l)) } : s)),
  };
}

const isSample = (u: URL, port: string) => LOCAL.test(u.hostname) && u.port === port && (u.pathname === "/portal" || u.pathname.startsWith("/portal/"));

/**
 * `ownSaved`: a workflow coming back from your own backup. It may be unfinished (a step with no address
 * yet) or large, and refusing it would refuse the whole backup. It is hardened all the same, and the
 * runner still opens only web addresses on the allowed sites.
 */
export function hardenImported(spec: WorkflowSpec, ownPort: string, { ownSaved = false } = {}): { spec: WorkflowSpec } | { error: string } {
  if (!ownSaved && (spec.steps.length > 300 || spec.inputs.length > 100)) return { error: "This workflow is too large to import." };
  // An example made on another port still means "the sample portal": point it at this one.
  spec = moveSamplePortalHere(spec, ownPort);
  const origins = spec.allowedOrigins.map(webUrl);
  if (origins.some((u) => !u)) return { error: "Every allowed website must be a full http or https address." };
  // Check the very target the runner will open, whatever it calls itself.
  const targets = spec.steps.filter((s) => s.kind === "navigate").map((s) => s.locators.find((l) => l.strategy === "url") ?? s.locators[0]);
  const urls = targets.map((t) => webUrl(t?.value ?? ""));
  if (!ownSaved && urls.some((u) => !u)) return { error: "This workflow tries to open something that is not a website." };

  // Only a workflow that stays inside the built-in sample portal keeps its own settings.
  const sampleOnly = urls.length > 0 && urls.every((u) => u && isSample(u, ownPort)) && origins.every((u) => LOCAL.test(u!.hostname) && u!.port === ownPort);
  return {
    spec: {
      ...spec,
      // A pattern is a regular expression, and a hostile one can freeze the app.
      inputs: spec.inputs.map(({ pattern: _drop, ...input }) => input),
      steps: sampleOnly
        ? spec.steps
        : spec.steps.map((s) =>
            // Typing into a page a stranger chose can hand your data to that page, so it asks too.
            ["click", "press", "select", "upload", "download", "draft", "drag", "fill"].includes(s.kind)
              ? {
                  ...s,
                  kind: s.kind === "draft" ? ("click" as const) : s.kind,
                  approval: true,
                  sideEffect: "external-write" as const,
                  retries: { max: 0, backoffMs: 0, classify: "external-write" as const },
                }
              : s,
          ),
      provenance: { ...spec.provenance, reviewedAt: undefined }, // the importer must review it
    },
  };
}
