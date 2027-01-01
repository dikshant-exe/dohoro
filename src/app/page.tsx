import Link from "next/link";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { runs as runsTable, workflows as workflowsTable } from "@/db/schema";
import { listReviews, listReviewsNeedingAction } from "@/lib/store";
import { reconcileInterruptedRuns } from "@/lib/runtime/runner";
import { wasDelivered } from "@/lib/runtime/settle";
import { Panel, PanelHead, StatusChip, Empty, Btn, PageHeader } from "@/components/ui";
import Icon from "@/components/Icon";

export const dynamic = "force-dynamic";

const TROUBLE = ["failed", "needs-attention", "interrupted", "preflight-blocked", "paused"];

export default async function HomePage() {
  await reconcileInterruptedRuns();

  const workflows = await db.select().from(workflowsTable).orderBy(desc(workflowsTable.updatedAt));
  const runs = await db.select().from(runsTable).orderBy(desc(runsTable.createdAt)).limit(100);
  const reviews = await listReviewsNeedingAction();
  const cancelled = new Set(runs.filter((r) => r.status === "cancelled").map((r) => r.id));
  const unsent = (await listReviews()).filter((r) => r.status === "approved" && r.kind !== "structured-change" && !wasDelivered(r) && !cancelled.has(r.runId));

  const names = new Map(workflows.map((w) => [w.id, w.name]));
  const lastRun = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (!lastRun.has(r.workflowId)) lastRun.set(r.workflowId, r);
  const recent = runs.slice(0, 6);
  const trouble = runs.filter((r) => TROUBLE.includes(r.status)).slice(0, 3);
  const title = (r: (typeof runs)[number]) => (r.mode === "batch" ? `Batch · ${r.csvName ?? "import.csv"}` : "Single run");

  return (
    <main className="space-y-7 pt-7">
      <PageHeader title="Home" lead="Do a browser task once while Dohoro watches, then repeat it for a whole list." actions={<Btn href="/teach"><Icon name="record" />Teach a task</Btn>} />

      {workflows.length === 0 && (
        <Panel>
          <PanelHead title="Try it with the sample portal" note="Fake data, nothing leaves your computer. About five minutes." />
          <ol className="grid divide-y divide-[var(--line)] md:grid-cols-4 md:divide-x md:divide-y-0">
            {[
              { t: "Start teaching", d: "Only your actions on the page are recorded.", href: "/teach" },
              { t: "Prepare one invoice email", d: "In the sample portal: recipient, subject, message, attachment.", href: "/portal" },
              { t: "Check the steps", d: "See what was recorded and what will change each time.", href: "/library" },
              { t: "Run it on a list", d: "Each result waits for your approval.", href: "/runs/new" },
            ].map((s, i) => (
              <li key={s.t} className="p-5">
                <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-soft)] text-sm font-semibold text-[var(--accent)]">{i + 1}</span>
                <p className="mt-3 text-sm font-semibold">{s.t}</p>
                <p className="mt-1 text-[0.8125rem] leading-relaxed text-[var(--ink-soft)]">{s.d}</p>
                <Link href={s.href} className="mt-2 inline-flex items-center gap-1 text-[0.8125rem] font-semibold text-[var(--accent)] hover:underline">
                  Open <Icon name="arrow" className="h-3.5 w-3.5" />
                </Link>
              </li>
            ))}
          </ol>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-6">
          <Panel>
            <PanelHead
              title="Waiting for you"
              note={reviews.length ? `${reviews.length} to review. Nothing happens until you decide.` : "Nothing to review right now."}
              right={reviews.length ? <Btn href="/inbox">Review now</Btn> : undefined}
            />
            {reviews.length === 0 && unsent.length === 0 ? (
              <p className="flex items-center gap-2 px-5 py-5 text-sm text-[var(--ink-soft)]"><Icon name="check" className="h-4 w-4 text-emerald-700" />You are up to date.</p>
            ) : (
              <ul className="divide-y divide-[var(--line)]">
                {reviews.slice(0, 4).map((r) => (
                  <li key={r.id}>
                    <Link href={`/inbox?item=${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-[var(--bg-sunken)]">
                      <span className="min-w-0 truncate text-sm font-medium">{r.title}</span>
                      <StatusChip status={r.status} />
                    </Link>
                  </li>
                ))}
                {unsent.length > 0 && (
                  <li>
                    <Link href={`/inbox?item=${unsent[0]!.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-[var(--bg-sunken)]">
                      <span className="text-sm">{unsent.length} approved, not delivered or sent yet</span>
                      <StatusChip status="approved" />
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </Panel>

          <Panel>
            <PanelHead
              title="Saved workflows"
              note={workflows.length ? `${workflows.length} workflow${workflows.length === 1 ? "" : "s"}` : undefined}
              right={<Btn href="/library" variant="quiet">Library</Btn>}
            />
            {workflows.length === 0 ? (
              <Empty icon="flow" title="No workflows yet" body="Teach a task and your first workflow appears here." action={<Btn href="/teach" variant="ghost">Teach a task</Btn>} />
            ) : (
              <ul className="divide-y divide-[var(--line)]">
                {workflows.slice(0, 6).map((w) => {
                  const last = lastRun.get(w.id);
                  return (
                    <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0 flex-1 basis-48">
                        <Link href={`/workflows/${w.id}`} className="block truncate text-sm font-semibold hover:text-[var(--accent)]">{w.name}</Link>
                        <p className="truncate text-[0.8125rem] text-[var(--ink-soft)]">
                          {last ? `Last run ${new Date(last.createdAt).toLocaleDateString()}` : "Never run"} · version {w.currentVersion}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {last && <Link href={`/runs/${last.id}`}><StatusChip status={last.status} /><span className="sr-only">: open the last run of {w.name}</span></Link>}
                        <Btn href={`/runs/new?workflowId=${w.id}`} variant="ghost">Run</Btn>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          {trouble.length > 0 && (
            <Panel>
              <PanelHead title="Needs attention" />
              <ul className="divide-y divide-[var(--line)]">
                {trouble.map((r) => (
                  <li key={r.id}>
                    <Link href={`/runs/${r.id}`} className="block px-5 py-3 hover:bg-[var(--bg-sunken)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-medium">{names.get(r.workflowId) ?? "Deleted workflow"}</span>
                        <StatusChip status={r.status} />
                      </div>
                      {r.error && <p className="mt-1 line-clamp-2 text-[0.8125rem] text-[var(--ink-soft)]">{r.error.message}</p>}
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel>
            <PanelHead title="Recent runs" right={recent.length ? <Btn href="/runs" variant="quiet">History</Btn> : undefined} />
            {recent.length === 0 ? (
              <Empty icon="history" title="No runs yet" body="Results of every run show up here." action={<Btn href="/runs/new" variant="ghost">Set up a run</Btn>} />
            ) : (
              <ul className="divide-y divide-[var(--line)]">
                {recent.map((r) => (
                  <li key={r.id}>
                    <Link href={`/runs/${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-[var(--bg-sunken)]">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{names.get(r.workflowId) ?? "Deleted workflow"}</span>
                        <span className="block truncate text-[0.8125rem] text-[var(--ink-soft)]">
                          {title(r)} · {new Date(r.createdAt).toLocaleDateString()}{r.source === "mcp" ? " · prepared by an agent" : ""}
                        </span>
                      </span>
                      <StatusChip status={r.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </main>
  );
}
