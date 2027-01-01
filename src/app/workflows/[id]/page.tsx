"use client";

import { use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Panel, PanelHead, Btn, Notice, inputCls } from "@/components/ui";
import Icon from "@/components/Icon";
import Link from "next/link";
import { call } from "@/lib/client";
import AiHelp from "@/components/AiHelp";
import Repeat from "@/components/Repeat";
import type { WorkflowSpec, WorkflowStep, Locator } from "@/lib/workflow/schema";

const KIND_TONE: Record<string, string> = {
  navigate: "bg-sky-50 text-sky-800",
  click: "bg-violet-50 text-violet-800",
  fill: "bg-emerald-50 text-emerald-800",
  select: "bg-teal-50 text-teal-800",
  wait: "bg-stone-100 text-stone-700",
  extract: "bg-indigo-50 text-indigo-800",
  download: "bg-orange-50 text-orange-800",
  transform: "bg-stone-100 text-stone-700",
  template: "bg-stone-100 text-stone-700",
  drag: "bg-rose-50 text-rose-800",
  draft: "bg-amber-50 text-amber-900",
  review: "bg-amber-50 text-amber-900",
};

/** What a step can do to the website, in words. */
const EFFECT: Record<string, { label: string; tone: string }> = {
  read: { label: "Only reads", tone: "text-[var(--ink-soft)]" },
  "local-write": { label: "Saves a draft", tone: "text-indigo-800" },
  "external-write": { label: "Changes something", tone: "font-semibold text-orange-800" },
};

export default function StudioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [spec, setSpec] = useState<WorkflowSpec | null>(null);
  const [versions, setVersions] = useState<{ version: number; note: string; createdAt: string }[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"steps" | "inputs" | "policy">("steps");

  const load = useCallback(async () => {
    const data = await call<{ spec: WorkflowSpec; versions: { version: number; note: string; createdAt: string }[] }>(`/api/workflows/${id}`);
    setSpec(data.spec);
    setVersions(data.versions);
    setSelected((cur) => (data.spec.steps.some((s: WorkflowStep) => s.id === cur) ? cur : (data.spec.steps[0]?.id ?? null)));
  }, [id]);

  useEffect(() => {
    const t = setTimeout(() => load().catch((e) => setError(e.message)), 0);
    return () => clearTimeout(t);
  }, [load]);

  // Closing or reloading the tab would lose unsaved edits, so the browser asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update = (fn: (s: WorkflowSpec) => void) => {
    if (!spec) return;
    const next = structuredClone(spec);
    fn(next);
    setSpec(next);
    setDirty(true);
    setReviewed(false);
    setMessage("");
  };

  const move = (index: number, dir: -1 | 1) => {
    update((s) => {
      const i = index + dir;
      if (i < 0 || i >= s.steps.length) return;
      const [step] = s.steps.splice(index, 1);
      s.steps.splice(i, 0, step!);
    });
  };

  const patchStep = (stepId: string, fn: (st: WorkflowStep) => void) => {
    update((s) => {
      const st = s.steps.find((x) => x.id === stepId);
      if (st) fn(st);
    });
  };

  const save = async () => {
    if (!spec) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/workflows/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spec, note: "Edited in workflow studio" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Save failed");
      setSpec(data.spec);
      setDirty(false);
      setMessage(`Saved as version ${data.version}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async () => {
    const res = await fetch(`/api/workflows/${id}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "duplicate" }),
    });
    const data = await res.json();
    if (res.ok) router.push(`/workflows/${data.workflowId}`);
  };

  const confirmAndContinue = async () => {
    const res = await fetch(`/api/workflows/${id}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "confirm-review" }),
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error ?? "Could not record the review");
    router.push(`/runs/new?workflowId=${id}`);
  };

  const addStep = (kind: WorkflowStep["kind"], target: string, value: string) => {
    const stepId = `m${Date.now().toString(36)}`;
    update((s) => {
      const strategy = kind === "navigate" ? "url" : kind === "fill" || kind === "select" ? "label" : "text";
      const added: WorkflowStep = {
        id: stepId,
        kind,
        label: `${kind[0]!.toUpperCase()}${kind.slice(1)}: ${target}`.slice(0, 80),
        locators: [{ strategy, value: target, weight: 70, rationale: "added manually" }],
        bindings: kind === "fill" || kind === "select" ? [{ value, transform: "none" }] : [],
        timeoutMs: 10000,
        retries: { max: 1, backoffMs: 250, classify: "read" },
        expected: { kind: "none", value: "" },
        sideEffect: "read",
        evidence: { note: "Added manually by you. This action was not observed during teaching." },
        recovery: "pause-for-repair",
        excluded: false,
        approval: kind === "drag",
      };
      if (kind === "drag") {
        added.dropTarget = [{ strategy: "text", value, weight: 70, rationale: "added manually" }];
        added.bindings = [];
        added.sideEffect = "external-write";
        added.retries = { max: 0, backoffMs: 250, classify: "external-write" };
      }
      // Insert after the selected step, but never after the draft or review.
      const at = s.steps.findIndex((x) => x.id === selected);
      const end = s.steps.findIndex((x) => x.kind === "draft" || x.kind === "review");
      const index = at < 0 ? s.steps.length : at + 1;
      s.steps.splice(end < 0 ? index : Math.min(index, end), 0, added);
    });
    setSelected(stepId);
  };

  if (!spec) {
    return (
      <main className="pt-10">
        <p className="text-sm text-[var(--ink-soft)]">{error || "Loading workflow…"}</p>
      </main>
    );
  }

  const step = spec.steps.find((s) => s.id === selected) ?? null;
  const ambiguous = spec.steps.filter((s) => s.ambiguity && !s.ambiguity.resolved);
  const unresolvedLocators = spec.steps.filter((s) => s.locators.length === 0 && ["click", "fill", "select", "draft"].includes(s.kind));

  const blockers = [
    ...ambiguous.map((s) => ({ step: s.id, text: `“${s.label}”: ${s.ambiguity?.reason}` })),
    ...unresolvedLocators.map((s) => ({ step: s.id, text: `“${s.label}” has no target yet. Set one before running.` })),
  ];
  const isReviewed = !dirty && Boolean(spec.provenance.reviewedAt);

  return (
    <main className="space-y-6 pt-7">
      <Link href="/library" className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-[var(--ink-soft)] hover:text-[var(--ink)]">
        <Icon name="arrow" className="h-3.5 w-3.5 rotate-180" /> All workflows
      </Link>
      <div className="!mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-80">
          <h1 className="sr-only">{spec.name || "Untitled workflow"}</h1>
          <input
            aria-label="Workflow name"
            className="-mx-2 w-full rounded-lg border border-transparent bg-transparent px-2 text-[1.75rem] font-semibold leading-tight hover:border-[var(--line-strong)] focus:border-[var(--accent)]"
            maxLength={120}
            value={spec.name}
            onChange={(e) => update((s) => { s.name = e.target.value; })}
          />
          <textarea
            aria-label="Description"
            className="-mx-2 mt-1 w-full resize-y rounded-lg border border-transparent bg-transparent px-2 py-1 text-[0.9375rem] text-[var(--ink-soft)] hover:border-[var(--line-strong)] focus:border-[var(--accent)]"
            rows={2}
            maxLength={500}
            value={spec.description}
            onChange={(e) => update((s) => { s.description = e.target.value; })}
          />
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-[var(--ink-soft)]">
            <span>{spec.steps.filter((s) => !s.excluded).length} active steps</span>
            <span>{spec.inputs.length} parameters</span>
            <span className="break-all">Works on {spec.allowedOrigins.map((o) => new URL(o).host).join(", ")}</span>
          </p>
        </div>
      </div>

      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 border-b border-[var(--line)] bg-[var(--bg)] px-1 py-3">
        <span role="status" className={`mr-auto text-sm ${dirty ? "font-semibold text-amber-800" : "text-[var(--ink-soft)]"}`}>
          {dirty ? "Unsaved changes" : "All changes saved"}
        </span>
        <Btn onClick={duplicate} variant="ghost">Duplicate</Btn>
        <Btn onClick={save} disabled={!dirty || busy}>{dirty ? "Save as new version" : "Saved"}</Btn>
        <Btn onClick={() => router.push(`/runs/new?workflowId=${id}`)} variant="ghost" disabled={dirty} title={dirty ? "Save your changes first" : "Set up a run or a test on one record"}>
          <Icon name="play" />
          Run
        </Btn>
      </div>

      {error && <Notice tone="bad">{error}</Notice>}
      {message && !error && <Notice tone="ok">{message}</Notice>}

      <Panel>
        <PanelHead title={blockers.length ? "Fix before running" : isReviewed ? "Ready to run" : "Check before running"} note="Parameters were guessed from one example. Confirm they match what you want to change each time." />
        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <ul className="min-w-0 space-y-1.5 text-sm">
            {blockers.map((b) => (
              <li key={b.step + b.text} className="flex gap-2 text-amber-900">
                <Icon name="alert" className="mt-0.5 h-4 w-4" />
                <button type="button" className="text-left underline" onClick={() => { setTab("steps"); setSelected(b.step); }}>{b.text}</button>
              </li>
            ))}
            {!blockers.length && <li className="flex gap-2"><Icon name="check" className="mt-0.5 h-4 w-4 text-emerald-700" />Every step has a target.</li>}
            <li className="flex gap-2">
              <Icon name={dirty ? "alert" : "check"} className={`mt-0.5 h-4 w-4 ${dirty ? "text-amber-700" : "text-emerald-700"}`} />
              {dirty ? "Save your changes first." : "Saved."}
            </li>
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
              I have reviewed the inferred mappings
            </label>
            <Btn onClick={confirmAndContinue} disabled={!reviewed || dirty || blockers.length > 0} title={dirty ? "Save your changes first" : undefined}>
              Continue to run setup
            </Btn>
          </div>
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-4">
          <div className="flex gap-1 rounded-lg bg-[var(--bg-sunken)] p-1">
            {(["steps", "inputs", "policy"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                type="button"
                aria-pressed={tab === t}
                className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-[var(--bg-raised)] text-[var(--ink)] shadow-sm" : "text-[var(--ink-soft)] hover:text-[var(--ink)]"}`}
              >
                {t === "steps" ? "Steps" : t === "inputs" ? "Parameters" : "Safety rules"}
              </button>
            ))}
          </div>

          {tab === "steps" && (
            <ol className="space-y-2">
              {spec.steps.map((s, i) => (
                <li key={s.id} className={`flex items-stretch gap-1 rounded-md border transition ${selected === s.id ? "border-[var(--accent)] bg-white" : "border-[var(--line)] bg-white/70 hover:bg-white"} ${s.excluded ? "opacity-55" : ""}`}>
                  <button onClick={() => setSelected(s.id)} aria-current={selected === s.id ? "true" : undefined} className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-4 py-3 text-left">
                    <span className="w-6 text-center text-[11px] font-semibold tabular-nums text-[var(--ink-soft)]">{i + 1}</span>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-medium ${KIND_TONE[s.kind] ?? "bg-stone-100 text-stone-700"}`}>
                      {s.kind}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm font-semibold">{s.label}</span>
                      <span className={`block text-xs ${EFFECT[s.sideEffect]?.tone}`}>{EFFECT[s.sideEffect]?.label ?? s.sideEffect}{s.approval ? " · asks you first" : ""}</span>
                    </span>
                    {s.ambiguity && !s.ambiguity.resolved && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">ambiguous</span>}
                    {s.excluded && <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">excluded</span>}
                  </button>
                  <span className="flex items-center gap-1 pr-2">
                    <button type="button" onClick={() => move(i, -1)} aria-label={`Move step ${i + 1} up`} disabled={i === 0} className="h-8 w-8 rounded-md text-sm hover:bg-[var(--bg-sunken)] disabled:opacity-30" title="Move up">
                      ↑
                    </button>
                    <button type="button" onClick={() => move(i, 1)} aria-label={`Move step ${i + 1} down`} disabled={i === spec.steps.length - 1} className="h-8 w-8 rounded-md text-sm hover:bg-[var(--bg-sunken)] disabled:opacity-30" title="Move down">
                      ↓
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          )}
          {tab === "steps" && <AddStep onAdd={addStep} />}

          {tab === "inputs" && (
            <Panel>
              <PanelHead title="Parameters" note="Example input and expected format come from the demonstration" />
              <ul className="divide-y divide-[var(--line)]">
                {spec.inputs.map((inp) => (
                  <li key={inp.id} className="px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium">{inp.label}</p>
                        <p className="text-xs text-[var(--ink-soft)]">
                          id <code className="rounded bg-stone-100 px-1">{inp.id}</code> · type {inp.type} · {inp.required ? "required" : "optional"}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        {inp.runtimeSupplied && <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-900">runtime value</span>}
                        <span className="rounded bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600">inferred</span>
                      </div>
                    </div>
                    {inp.example && (
                      <p className="mt-2 rounded border border-dashed border-[var(--line)] bg-white px-3 py-2 text-xs">
                        <span className="font-medium text-[var(--ink-soft)]">Observed example:</span> <span className="font-mono">{inp.example.slice(0, 120)}</span>
                      </p>
                    )}
                    {inp.help && <p className="mt-1.5 text-xs text-[var(--ink-soft)]">{inp.help}</p>}
                    <div className="mt-2 flex gap-2">
                      <input
                        className={inputCls}
                        value={inp.csvColumn ?? ""}
                        placeholder="Default CSV column (optional)"
                        onChange={(e) => update((s) => {
                          const target = s.inputs.find((x) => x.id === inp.id);
                          if (target) target.csvColumn = e.target.value || undefined;
                        })}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {tab === "policy" && (
            <div className="space-y-4">
              <Panel>
                <PanelHead title="Origins & capabilities" note="Enforced before every navigation" />
                <ul className="space-y-2 p-5 text-sm">
                  {spec.allowedOrigins.map((o) => (
                    <li key={o} className="flex items-center justify-between rounded border border-[var(--line)] bg-white px-3 py-2">
                      <code className="text-xs">{o}</code>
                      <span className="flex items-center gap-3">
                        <span className="text-xs font-semibold text-emerald-700">allowed</span>
                        <button
                          type="button"
                          disabled={spec.allowedOrigins.length <= 1}
                          aria-label={`Stop allowing ${o}`}
                          className="text-xs text-[var(--ink-soft)] underline disabled:opacity-40"
                          onClick={() => update((s) => { s.allowedOrigins = s.allowedOrigins.filter((x) => x !== o); })}
                        >
                          Remove
                        </button>
                      </span>
                    </li>
                  ))}
                  <li>
                    <form
                      className="flex flex-wrap items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const input = (e.currentTarget.elements.namedItem("site") as HTMLInputElement).value.trim();
                        try {
                          const u = new URL(input);
                          if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("scheme");
                          if (!spec.allowedOrigins.includes(u.origin)) update((s) => { s.allowedOrigins = [...s.allowedOrigins, u.origin]; });
                          (e.currentTarget.elements.namedItem("site") as HTMLInputElement).value = "";
                          setError("");
                        } catch {
                          setError("Enter a website address that starts with http:// or https://");
                        }
                      }}
                    >
                      <input name="site" aria-label="Allow another site" placeholder="https://accounts.example.com" className={`${inputCls} !w-72 flex-1`} />
                      <Btn type="submit" variant="ghost">Allow site</Btn>
                    </form>
                  </li>
                  {spec.capabilities.map((c) => (
                    <li key={c} className="text-xs text-[var(--ink-soft)]">capability: {c}</li>
                  ))}
                </ul>
              </Panel>
              <Panel>
                <PanelHead title="Preconditions" />
                <ul className="space-y-1.5 p-5 text-sm text-[var(--ink-soft)]">
                  {spec.preconditions.map((p, i) => (
                    <li key={i}><strong className="text-[var(--ink)]">{p.kind}</strong> — {p.detail}</li>
                  ))}
                </ul>
              </Panel>
              <Panel>
                <PanelHead title="Postconditions" />
                <ul className="space-y-1.5 p-5 text-sm text-[var(--ink-soft)]">
                  {spec.postconditions.map((p, i) => (
                    <li key={i}><strong className="text-[var(--ink)]">{p.kind}</strong> — {p.detail}</li>
                  ))}
                </ul>
              </Panel>
              <Panel>
                <PanelHead title="Review requirements" />
                <div className="space-y-2 p-5 text-sm text-[var(--ink-soft)]">
                  <p>Required: <strong className="text-[var(--ink)]">{spec.review.required ? "yes" : "no"}</strong></p>
                  <p>Kinds: {spec.review.kinds.join(", ")}</p>
                  <p>{spec.review.note}</p>
                </div>
              </Panel>
              <Panel>
                <PanelHead title="Version history" />
                <ul className="divide-y divide-[var(--line)] text-sm">
                  {versions.map((v) => (
                    <li key={v.version} className="flex items-center justify-between px-5 py-2.5">
                      <span className="font-semibold">v{v.version}</span>
                      <span className="flex-1 px-3 text-xs text-[var(--ink-soft)]">{v.note}</span>
                      <span className="text-xs text-[var(--ink-soft)]">{new Date(v.createdAt).toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
              </Panel>
            </div>
          )}
        </div>

        {/* Step configuration & evidence */}
        <aside className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-y-auto">
          {step ? (
            <Panel>
              <PanelHead
                title={`Step ${spec.steps.indexOf(step) + 1} settings`}
                note={step.excluded ? "Excluded: this step is not run." : EFFECT[step.sideEffect]?.label}
              />
              <div className="space-y-4 p-5">
                <label className="block">
                  <span className="text-xs font-medium text-[var(--ink-soft)]">Label</span>
                  <input className={`${inputCls} mt-1`} value={step.label} onChange={(e) => patchStep(step.id, (s) => { s.label = e.target.value; })} />
                </label>

                <div>
                  <p className="text-xs font-medium text-[var(--ink-soft)]">Action type</p>
                  <p className="mt-1 rounded border border-[var(--line)] bg-white px-3 py-2 text-sm font-semibold">{step.kind}</p>
                </div>

                {(step.kind === "click" || step.kind === "press" || step.kind === "drag") && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={step.approval}
                      onChange={(e) =>
                        patchStep(step.id, (s) => {
                          const on = e.target.checked;
                          s.approval = on;
                          s.sideEffect = on ? "external-write" : "read";
                          s.retries = { ...s.retries, max: on ? 0 : 1, classify: on ? "external-write" : "read" };
                        })
                      }
                    />
                    Ask me before this step. Turn off only if it changes nothing.
                  </label>
                )}

                <div>
                  <p className="text-xs font-medium text-[var(--ink-soft)]">Expected observable result</p>
                  <div className="mt-1 flex gap-2">
                    <select
                      aria-label="Kind of expected result"
                      className={`${inputCls} w-32`}
                      value={step.expected.kind}
                      onChange={(e) => patchStep(step.id, (s) => { s.expected.kind = e.target.value as "none"; })}
                    >
                      {["none", "url-contains", "visible-text", "element-count", "value"].map((k) => (
                        <option key={k} value={k}>{k}</option>
                      ))}
                    </select>
                    <input className={inputCls} value={step.expected.value} placeholder="expected value" onChange={(e) => patchStep(step.id, (s) => { s.expected.value = e.target.value; })} />
                  </div>
                </div>

                <details className="rounded-lg border border-[var(--line)]" open={step.locators.length === 0}>
                  <summary className="px-3 py-2 text-sm font-medium">Advanced: target, timing and checks</summary>
                  <div className="space-y-4 border-t border-[var(--line)] p-3">
                <div>
                  <p className="text-xs font-medium text-[var(--ink-soft)]">Target locators (tried by weight)</p>
                  <ul className="mt-1 space-y-1.5">
                    {step.locators.map((l, i) => (
                      <li key={i} className="rounded border border-[var(--line)] bg-white px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[var(--accent)]">{l.strategy}</span>
                          <span className="text-[10px] text-[var(--ink-soft)]">weight {l.weight}</span>
                        </div>
                        <input
                          aria-label={`Target value (${l.strategy})`}
                          className="mt-1 w-full bg-transparent text-xs font-mono outline-none"
                          value={l.value}
                          onChange={(e) => patchStep(step.id, (s) => { s.locators[i]!.value = e.target.value; })}
                        />
                        {l.rationale && <p className="mt-1 text-[11px] text-[var(--ink-soft)]">{l.rationale}</p>}
                      </li>
                    ))}
                    {step.locators.length === 0 && <li className="text-xs text-red-700">No locator — configure before running.</li>}
                  </ul>
                </div>

                <div>
                  <p className="text-xs font-medium text-[var(--ink-soft)]">Bindings</p>
                  <ul className="mt-1 space-y-1 text-xs">
                    {step.bindings.length === 0 && <li className="text-[var(--ink-soft)]">No parameters bound to this step.</li>}
                    {step.bindings.map((b, i) => (
                      <li key={i} className="rounded border border-[var(--line)] bg-white px-3 py-2 font-mono">
                        {b.input ? `{{${b.input}}}` : b.value} {b.transform !== "none" && <span className="text-[var(--accent)]">· {b.transform}</span>}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="block">
                    <span className="font-medium text-[var(--ink-soft)]">Timeout (ms)</span>
                    <input type="number" className={`${inputCls} mt-1`} value={step.timeoutMs} onChange={(e) => patchStep(step.id, (s) => { s.timeoutMs = Number(e.target.value); })} />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[var(--ink-soft)]">Retries</span>
                    <input type="number" className={`${inputCls} mt-1`} value={step.retries.max} min={0} max={5} onChange={(e) => patchStep(step.id, (s) => { s.retries.max = Number(e.target.value); })} />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[var(--ink-soft)]">Classify</span>
                    <select className={`${inputCls} mt-1`} value={step.retries.classify} onChange={(e) => patchStep(step.id, (s) => { s.retries.classify = e.target.value as "read"; })}>
                      <option value="read">read (safe to retry)</option>
                      <option value="local">local (recompute)</option>
                      <option value="external-write">external write (never blind-retry)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-[var(--ink-soft)]">Recovery</span>
                    <select className={`${inputCls} mt-1`} value={step.recovery} onChange={(e) => patchStep(step.id, (s) => { s.recovery = e.target.value as "fail"; })}>
                      <option value="fail">fail</option>
                      <option value="skip">skip</option>
                      <option value="pause-for-repair">pause for repair</option>
                    </select>
                  </label>
                </div>

                  </div>
                </details>

                {step.evidence && (
                  <div className="rounded border border-[var(--line)] bg-stone-50 p-3">
                    <p className="text-[11px] font-medium text-[var(--ink-soft)]">Observed during teaching</p>
                    <ul className="mt-1 space-y-0.5 text-xs text-[var(--ink-soft)]">
                      {step.evidence.url && <li>page: {step.evidence.url}</li>}
                      {step.evidence.observedAt && <li>at: {new Date(step.evidence.observedAt).toLocaleTimeString()}</li>}
                      {step.evidence.observedValue !== undefined && <li>value: <span className="font-mono">{step.evidence.observedValue || "(empty)"}</span></li>}
                      {step.evidence.accessibleName && <li>accessible name: {step.evidence.accessibleName}</li>}
                      {step.evidence.note && <li>{step.evidence.note}</li>}
                    </ul>
                  </div>
                )}

                {step.ambiguity && (
                  <div className={`rounded border p-3 ${step.ambiguity.resolved ? "border-emerald-300 bg-emerald-50" : "border-amber-400 bg-amber-50"}`}>
                    <p className="text-[11px] font-medium">Ambiguity {step.ambiguity.resolved ? "(reviewed)" : "(unresolved)"}</p>
                    <p className="mt-1 text-xs">{step.ambiguity.reason}</p>
                    <ul className="mt-1 list-disc pl-4 text-xs text-[var(--ink-soft)]">
                      {step.ambiguity.options.map((o) => <li key={o}>{o}</li>)}
                    </ul>
                    {!step.ambiguity.resolved && (
                      <Btn variant="ghost" onClick={() => patchStep(step.id, (s) => { if (s.ambiguity) s.ambiguity.resolved = true; })}>
                        Mark as reviewed
                      </Btn>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
                  <Btn variant="ghost" onClick={() => patchStep(step.id, (s) => { s.excluded = !s.excluded; })}>
                    {step.excluded ? "Include step" : "Exclude step"}
                  </Btn>
                  <Btn
                    variant="danger"
                    onClick={() => update((s) => { s.steps = s.steps.filter((x) => x.id !== step.id); setSelected(s.steps[0]?.id ?? null); })}
                  >
                    Remove step
                  </Btn>
                </div>
                <p className="text-[11px] text-[var(--ink-soft)]">
                  Use “Add a step” under the list for actions you did not demonstrate. The compiler never invents one.
                </p>
              </div>
            </Panel>
          ) : (
            <Panel>
              <div className="p-5 text-sm text-[var(--ink-soft)]">Select a step to configure it.</div>
            </Panel>
          )}
        </aside>
      </div>

      <section aria-labelledby="extras" className="space-y-4">
        <h2 id="extras" className="text-lg font-semibold">Optional</h2>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Repeat workflowId={id} inputs={spec.inputs} />
          <AiHelp workflowId={id} onUse={(name, description) => update((s) => { s.name = name; s.description = description; })} />
        </div>
      </section>

    </main>
  );
}

const MANUAL_KINDS = ["click", "navigate", "fill", "select", "wait", "extract", "drag"] as const;

function AddStep({ onAdd }: { onAdd: (kind: WorkflowStep["kind"], target: string, value: string) => void }) {
  const [kind, setKind] = useState<(typeof MANUAL_KINDS)[number]>("click");
  const [target, setTarget] = useState("");
  const [value, setValue] = useState("");
  const needsValue = kind === "fill" || kind === "select" || kind === "drag";
  const hint = kind === "navigate" ? "Page address" : kind === "drag" ? "Text of the item to drag" : needsValue ? "Field label" : "Visible text";

  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-[var(--line)] bg-white/70 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!target.trim() || (kind === "drag" && !value.trim())) return;
        onAdd(kind, target.trim(), value);
        setTarget("");
        setValue("");
      }}
    >
      <span className="text-xs font-medium text-[var(--ink-soft)]">Add a step</span>
      <select aria-label="Action type" className={`${inputCls} !w-28`} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
        {MANUAL_KINDS.map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <input aria-label={hint} className={`${inputCls} !w-52 flex-1`} placeholder={hint} value={target} onChange={(e) => setTarget(e.target.value)} />
      {needsValue && (
        <input
          aria-label={kind === "drag" ? "Text of where to drop it" : "Value"}
          className={`${inputCls} !w-44`}
          placeholder={kind === "drag" ? "Text of the drop area" : "Value or {{parameter}}"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      )}
      <Btn type="submit" variant="ghost" disabled={!target.trim() || (kind === "drag" && !value.trim())}>Add</Btn>
    </form>
  );
}
