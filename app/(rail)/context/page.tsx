import { ArchiveSection, DismissButton } from "../../../components/rail/archive-controls";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { PersonaLayer } from "../../../components/persona-layer";
import { PersonaSelect } from "../../../components/rail/persona-select";
import { Button, ButtonLink, Card, CompanyChip, PageHeader, Pill, TabLinks, Unavailable } from "../../../components/rail/primitives";
import { loadContextData, type ContextData } from "../../../lib/competitive-intelligence/context-data";
import { CONTEXT_TABS, contextHref, groupTimelineByMonth, heatLevel, monthLabel, type ContextTab } from "../../../lib/context-view";
import { resolveView } from "../../../lib/dashboard-format";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import type { ArchivedItem } from "../../../lib/competitive-intelligence/archive";
import { logFailure } from "../../../lib/monitoring";
import { lensBoost, lensMatches, personaTerms } from "../../../lib/personas/lens";
import { getPersonaRepository } from "../../../lib/personas/server";
import { SCOPE_PARAM } from "../../../lib/scope";

export const metadata: Metadata = { title: "Context" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const tabLabels: Record<ContextTab, string> = { insights: "Insights", matrix: "Matrix", timeline: "Timeline", journey: "Journey", briefs: "Briefs" };
const heatClasses = ["bg-subtle text-ink-muted", "bg-brand-tint text-brand-ink", "bg-brand/40 text-ink", "bg-brand text-on-brand"];
const inputClass = "h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink placeholder:text-ink-muted";

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ContextPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tab = resolveView(CONTEXT_TABS, params.tab);
  const scope = single(params.scope);
  const q = single(params.q)?.trim() || undefined;
  const showArchived = single(params.showArchived) === "1";
  let data: ContextData | null = null;
  try {
    data = await loadContextData({ scope, query: tab === "insights" ? q : undefined, showArchived });
  } catch (error) {
    logFailure("page", "context.load", error);
  }
  let archived: { insight: ArchivedItem[]; brief: ArchivedItem[] } = { insight: [], brief: [] };
  try {
    const repository = getCiRepository();
    const [insight, brief] = await Promise.all([repository.listArchived("insight"), repository.listArchived("brief")]);
    archived = { insight, brief };
  } catch (error) {
    logFailure("page", "context.archive", error);
  }
  let personas: { id: string; title: string; terms: string[] }[] = [];
  try {
    personas = (await getPersonaRepository().list()).map((persona) => ({ id: persona.id, title: persona.title, terms: personaTerms(persona) }));
  } catch (error) {
    logFailure("page", "context.personas", error);
  }
  const journeyPersonas = tab === "journey" ? await getPersonaRepository().list().catch((error) => { logFailure("page", "context.journey", error); return null; }) : [];
  const lens = personas.find((persona) => persona.id === single(params.persona)) ?? null;
  return (
    <>
      <PageHeader
        title="Context"
        description="Insights, themes, the buyer journey and briefs, with the evidence behind each. Ranking and counts are rule-based."
        actions={<>{tab === "journey" ? null : <Suspense fallback={null}><PersonaSelect personas={personas} /></Suspense>}<ButtonLink href="/dataset?tab=personas" variant="text">Persona library</ButtonLink></>}
      />
      <TabLinks label="Context sections" tabs={CONTEXT_TABS.map((id) => ({ href: contextHref({ tab: id, showArchived, scope, persona: lens?.id }), label: tabLabels[id], active: id === tab }))} />
      <div className="mt-6 space-y-6">
        {!data && tab !== "journey" ? <Unavailable what="Context" /> : null}
        {data && tab === "insights" ? <InsightsTab data={data} q={q} scope={scope} showArchived={showArchived} lens={lens} archived={archived.insight} /> : null}
        {data && tab === "matrix" ? <MatrixTab data={data} /> : null}
        {data && tab === "timeline" ? <TimelineTab data={data} /> : null}
        {tab === "journey" ? (journeyPersonas ? <div className="persona-page"><PersonaLayer personas={journeyPersonas} mode="journey" initialId={single(params.persona)} /></div> : <Unavailable what="Customer journey" />) : null}
        {data && tab === "briefs" ? <BriefsTab data={data} archived={archived.brief} /> : null}
      </div>
    </>
  );
}

type Lens = { id: string; title: string; terms: string[] } | null;

function InsightsTab({ data, q, scope, showArchived, lens, archived }: { data: ContextData; q: string | undefined; scope: string | undefined; showArchived: boolean; lens: Lens; archived: ArchivedItem[] }) {
  // With a persona lens, insights that mention the persona's priorities gain up to
  // 15 ranking points. The stored score is untouched; this only changes the order shown.
  const ranked = data.insights
    .map((insight) => {
      const matches = lens ? lensMatches(lens.terms, [insight.title, insight.summary, ...insight.recommendedActions].join(" ")) : [];
      return { insight, matches, weighted: insight.finalScore + lensBoost(matches) };
    })
    .sort((left, right) => right.weighted - left.weighted || right.insight.finalScore - left.insight.finalScore);
  const actions = ranked.slice(0, 5).map(({ insight }) => insight).slice(0, 5).flatMap((insight) => insight.recommendedActions.slice(0, 2).map((action) => ({ action, insight })));
  return (
    <>
      <Card title="Search">
        <form method="get" className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="tab" value="insights" />
          {scope ? <input type="hidden" name={SCOPE_PARAM} value={scope} /> : null}
          {showArchived ? <input type="hidden" name="showArchived" value="1" /> : null}
          <input name="q" defaultValue={q} placeholder="Search insight titles and summaries" aria-label="Search insights" className={`${inputClass} min-w-64 flex-1`} />
          <Button type="submit">Search</Button>
        </form>
        <p className="mt-3 text-xs text-ink-muted">{data.insights.length} active insight{data.insights.length === 1 ? "" : "s"} for {data.scopeLabel.toLowerCase()}. Each insight links to the evidence it cites. Scores are computed by rule, not by AI.{lens ? ` Re-weighted for ${lens.title}: insights that mention their priorities move up by up to 15 points.` : ""}</p>
      </Card>
      <Card title="Thinking points, ranked">
        {data.insights.length ? (
          <ul className="divide-y divide-line">
            {ranked.map(({ insight, matches }) => (
              <li key={insight.id} className="flex items-start gap-2">
                <Link href={`/competitive-intelligence/insights/${insight.id}`} className="flex min-w-0 flex-1 items-start gap-4 py-3 hover:bg-subtle">
                  <div className="w-14 shrink-0 text-center" aria-label={`Score ${insight.finalScore} out of 100`}>
                    <p className="text-xl font-medium text-ink">{insight.finalScore}</p>
                    <p className="text-[10px] text-ink-muted">/100</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-ink-muted">{insight.companyName} · {formatCiDate(insight.generatedAt)}</p>
                    <p className="text-sm font-medium text-ink">{insight.title}</p>
                    <p className="mt-0.5 text-sm text-ink-muted">{insight.summary}</p>
                    {insight.categories.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">{insight.categories.slice(0, 4).map((category) => <Pill key={category}>{category.replaceAll("-", " ")}</Pill>)}</div> : null}
                    {lens && matches.length ? <p className="mt-1.5 text-xs text-brand-ink">Matches {lens.title}: {matches.slice(0, 5).join(", ")}</p> : null}
                  </div>
                </Link>
                <div className="py-3"><DismissButton entity="insight" id={insight.id} /></div>
              </li>
            ))}
          </ul>
        ) : <p className="py-6 text-center text-sm text-ink-muted">No active insights match.</p>}
      </Card>
      <ArchiveSection entity="insight" items={archived} title="Archived insights" />
      {actions.length ? (
        <Card title="Recommended actions">
          <p className="mb-3 text-sm text-ink-muted">From the five highest-ranked insights. Confidence repeats the insight&apos;s score.</p>
          <ul className="divide-y divide-line">
            {actions.map(({ action, insight }, index) => (
              <li key={`${insight.id}-${index}`} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink">{action}</p>
                  <p className="text-xs text-ink-muted">{insight.companyName} · {insight.title}</p>
                </div>
                <Pill>Confidence {insight.confidence}/100</Pill>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}

function MatrixTab({ data }: { data: ContextData }) {
  const { columns, rows } = data.matrix;
  return (
    <Card title="Theme matrix">
      <p className="mb-3 text-sm text-ink-muted">Evidence items per theme and company. These are counts of what was captured, not scores. {columns.some((column) => column.isSelf) ? "Self is always shown as the reference." : "Mark a company as Self in Dataset to pin it as the reference column."}</p>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-muted">
                <th scope="col" className="py-2 pr-4 font-medium">Theme</th>
                {columns.map((column) => <th key={column.id} scope="col" className="px-1 py-2 text-center font-medium"><CompanyChip id={column.id} name={column.name} self={column.isSelf} /></th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.slug} className="border-t border-line">
                  <th scope="row" className="py-1.5 pr-4 text-left font-normal text-ink">{row.label}</th>
                  {row.cells.map((count, index) => (
                    <td key={columns[index].id} className="px-1 py-1">
                      <div title={`${columns[index].name} · ${row.label}: ${count} evidence item${count === 1 ? "" : "s"}`} className={`rounded-md py-1.5 text-center tabular-nums ${heatClasses[heatLevel(count)]}`}>{count}</div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-ink-muted">Shading: none, 1–2, 3–5, 6 or more evidence items.</p>
        </div>
      ) : <p className="py-6 text-center text-sm text-ink-muted">No categorised competitor evidence in this scope yet.</p>}
    </Card>
  );
}

function TimelineTab({ data }: { data: ContextData }) {
  const groups = groupTimelineByMonth(data.timeline);
  return (
    <Card title="Evidence timeline">
      <p className="mb-3 text-sm text-ink-muted">The latest 100 captured evidence versions, by publication date (or retrieval date when none is known).</p>
      {groups.length ? groups.map((group) => (
        <section key={group.month} className="mb-5 last:mb-0">
          <h3 className="mb-2 text-xs font-medium text-ink-muted">{monthLabel(group.month)}</h3>
          <ol className="space-y-3 border-l border-line pl-4">
            {group.items.map((item) => (
              <li key={item.id} className="relative">
                <span aria-hidden="true" className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-brand" />
                <Link href={`/competitive-intelligence/evidence/${item.id}`} className="block hover:underline">
                  <p className="text-xs text-ink-muted">{formatCiDate(item.date)} · {item.companyName}</p>
                  <p className="text-sm text-ink">{item.title}</p>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )) : <p className="py-6 text-center text-sm text-ink-muted">No evidence in this scope yet.</p>}
    </Card>
  );
}

function BriefsTab({ data, archived }: { data: ContextData; archived: ArchivedItem[] }) {
  const latest = new Map<string, (typeof data.briefs)[number]>();
  for (const brief of data.briefs) if (!latest.has(brief.companyId)) latest.set(brief.companyId, brief);
  return (
    <>
      <Card title="Stakeholder briefings">
        <p className="mb-3 text-sm text-ink-muted">A plain-language view per company: what changed, why it matters, what to do.</p>
        {latest.size ? (
          <ul className="divide-y divide-line">
            {[...latest.values()].map((brief) => (
              <li key={brief.companyId}>
                <Link href={`/competitive-intelligence/companies/${brief.companyId}/briefing`} className="flex items-center justify-between gap-3 py-3 hover:bg-subtle">
                  <span className="text-sm font-medium text-ink">{brief.companyName}</span>
                  <span className="text-xs text-ink-muted">Updated {formatCiDate(brief.generatedAt)} →</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="py-6 text-center text-sm text-ink-muted">No briefings ready yet. Briefings appear once a company has enough evidence for a reliable brief.</p>}
      </Card>
      <Card title="Brief archive">
        <p className="mb-3 text-sm text-ink-muted">Every saved version keeps the exact evidence and insight versions it used.</p>
        {data.briefs.length ? (
          <ul className="divide-y divide-line">
            {data.briefs.map((brief) => (
              <li key={brief.id} className="flex items-center gap-2">
                <Link href={`/competitive-intelligence/briefs/${brief.id}`} className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3 py-3 hover:bg-subtle">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{brief.title}</p>
                    <p className="text-xs text-ink-muted">{brief.companyName} · v{brief.version} · {brief.evidenceCount} evidence source{brief.evidenceCount === 1 ? "" : "s"} · {formatCiDate(brief.generatedAt)}</p>
                  </div>
                  <Pill tone={brief.status === "active" ? "success" : "neutral"}>{brief.status}</Pill>
                </Link>
                <DismissButton entity="brief" id={brief.id} />
              </li>
            ))}
          </ul>
        ) : <p className="py-6 text-center text-sm text-ink-muted">No briefs generated. Open a company profile and generate an evidence-backed brief.</p>}
      </Card>
      <ArchiveSection entity="brief" items={archived} title="Archived briefs" />
    </>
  );
}
