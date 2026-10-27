import { ArchiveSection, DismissButton } from "../../../components/rail/archive-controls";
import type { Metadata } from "next";
import { WorkingContextLink as Link } from "../../../components/rail/working-context-link";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { AddThinkingPoint, ManualPoint, PositioningWorkspace } from "../../../components/rail/context-panels";
import { getPositioningService } from "../../../lib/competitive-intelligence/positioning-server";
import type { PositioningState } from "../../../lib/competitive-intelligence/positioning-service";
import { OnboardingChecklistCard } from "../../../components/rail/onboarding/checklist-card";
import { PersonaSelect } from "../../../components/rail/persona-select";
import { ButtonLink, Card, CompanyChip, PageHeader, Pill, TabLinks, Unavailable } from "../../../components/rail/primitives";
import { TimelineTab } from "./timeline-tab";
import { CI_BUYING_STAGES } from "../../../lib/competitive-intelligence/stage-prior";
import type { FunnelCoverage } from "../../../lib/competitive-intelligence/signals-repository";
import { loadContextData, type ContextData } from "../../../lib/competitive-intelligence/context-data";
import { CLAIM_STRENGTH_RULE, CLAIM_STRENGTH_WORDS, claimStrength, confidenceWord } from "../../../lib/context-manual";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { getDossierRepository } from "../../../lib/competitive-intelligence/dossier-server";
import type { DossierSummary } from "../../../lib/competitive-intelligence/dossier-repository";
import { getOnboardingService } from "../../../lib/competitive-intelligence/onboarding-server";
import type { OnboardingStatus } from "../../../lib/competitive-intelligence/onboarding";
import type { ArchivedItem } from "../../../lib/competitive-intelligence/archive";
import { logFailure } from "../../../lib/monitoring";
import { lensBoost, lensMatches, personaTerms } from "../../../lib/personas/lens";
import { getPersonaRepository } from "../../../lib/personas/server";
import { companyColor } from "../../../lib/scope";
import { pageOffset, paramsHref } from "../../../lib/result-page";
import { ResultPagination } from "../../../components/rail/result-pagination";
import { MarketContextControl } from "../../../components/rail/market-context-control";
import { includesMarketContext, knowledgeCompanyIds } from "../../../lib/scope";
import { briefReadiness, isBriefNotReady } from "../../../lib/competitive-intelligence/stakeholder-brief";

export const metadata: Metadata = { title: "Context" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const heatClasses = ["bg-subtle text-ink-muted", "bg-brand-tint text-brand-ink", "bg-brand/40 text-ink", "bg-brand text-on-brand"];
const CONTEXT_TABS = ["overview", "timeline", "dossiers"] as const;
type ContextTab = (typeof CONTEXT_TABS)[number];
const TAB_LABELS: Record<ContextTab, string> = { overview: "Overview", timeline: "Timeline", dossiers: "Dossiers" };

/** Old links: ?tab=insights lands on the overview, ?tab=briefs on Dossiers (plan 2.2). */
function parseTab(value: string | undefined): ContextTab {
  if (value === "briefs") return "dossiers";
  return (CONTEXT_TABS as readonly string[]).includes(value ?? "") ? value as ContextTab : "overview";
}

function tabHref(tab: ContextTab, params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  if (tab !== "overview") query.set("tab", tab);
  for (const key of ["scope", "persona", "showArchived", "market"]) {
    const value = single(params[key]);
    if (value) query.set(key, value);
  }
  const text = query.toString();
  return text ? `/context?${text}` : "/context";
}

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ContextPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tab = parseTab(single(params.tab));
  const tabs = <TabLinks label="Context sections" tabs={CONTEXT_TABS.map((id) => ({ href: tabHref(id, params), label: TAB_LABELS[id], active: id === tab }))} />;
  if (tab === "timeline") {
    // Onboarding's last step embeds the timeline on its own page, without this page's header.
    if (single(params.embedded) === "1") return <TimelineTab params={params} />;
    return (
      <>
        <PageHeader title="Context" description="How each organisation evolved, in what market context, and what is coming. Only reviewed events show unless you ask for proposed ones." />
        <div className="space-y-4">{tabs}<TimelineTab params={params} /></div>
      </>
    );
  }
  const scope = single(params.scope);
  const showArchived = single(params.showArchived) === "1";
  let data: ContextData | null = null;
  try {
    data = await loadContextData({ scope, showArchived, marketContext: includesMarketContext(params.market), insightOffset: pageOffset(params.insightPage, 100) });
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
  const lens = personas.find((persona) => persona.id === single(params.persona)) ?? null;
  let dossiers: DossierSummary[] | null = null;
  if (tab === "dossiers") {
    try {
      dossiers = await getDossierRepository().listLatestDossiers({ includeArchived: showArchived });
    } catch (error) {
      logFailure("page", "context.dossiers", error);
    }
  }
  // One funnel per company in the matrix: a company whose stage tables are not migrated yet is simply left out.
  let funnels: { id: string; name: string; isSelf: boolean; coverage: FunnelCoverage }[] = [];
  if (data && tab === "overview") {
    const repository = getCiRepository();
    const settled = await Promise.all(data.matrix.columns.map(async (column) => {
      const coverage = await repository.signals.funnelCoverage(column.id).catch(() => null);
      return coverage ? { id: column.id, name: column.name, isSelf: column.isSelf, coverage } : null;
    }));
    funnels = settled.flatMap((item) => item ? [item] : []);
  }
  // Axis choice and suggestions need migration 0034 and signals; without them the map stays manual.
  let positioning: PositioningState | null = null;
  if (data && tab === "overview") {
    try {
      positioning = await getPositioningService().state(data.matrix.columns.map((company) => company.id));
      if (positioning.mapKey !== data.mapKey) throw new Error("Positioning axes changed while loading. Reload the map.");
    } catch (error) {
      positioning = null;
      logFailure("page", "context.positioning", error);
    }
  }
  let onboarding: OnboardingStatus | null = null;
  try {
    onboarding = await getOnboardingService().status();
  } catch (error) {
    logFailure("page", "context.onboarding", error);
  }
  return (
    <>
      {params.embedded === "1" ? null : <OnboardingChecklistCard status={onboarding} />}
      <PageHeader
        title="Context"
        description="Thinking points, positioning, themes and campaign hooks, with the evidence behind each. Ranking and counts are rule-based."
        actions={<><PersonaSelect personas={personas} selectedId={single(params.persona)} /><ButtonLink href="/dataset?tab=personas" variant="text">Persona library</ButtonLink></>}
      />
      {tabs}
      <MarketContextControl path="/context" params={params} />
      {!data ? <div className="mt-4"><Unavailable what="Context" /></div> : tab === "dossiers" ? (
        <div className="space-y-4">
          <DossiersCard data={data} dossiers={dossiers} scope={scope} marketContext={includesMarketContext(params.market)} />
          <BriefsSection data={data} archivedBriefs={archived.brief} />
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <ResultPagination page={data.insightPage} href={paramsHref("/context", params)} pageKey="insightPage" label="Insights" />
          <p className="text-xs text-ink-muted">Thinking points and campaign hooks use the loaded insight page; persona ranking applies within that page. The comparison matrix and reviewed Timeline have their own data.</p>
          <div className="grid gap-4 lg:grid-cols-3">
            <ThinkingPoints data={data} lens={lens} evidenceTotal={funnels.reduce((sum, funnel) => sum + funnel.coverage.total, 0)} />
            <Card title="Positioning map">
              {data.mapAvailable ? <PositioningWorkspace
                key={`${data.mapKey}|${data.matrix.columns.map((company) => company.id).join(",")}|${suggestionKey(positioning)}`}
                companies={data.matrix.columns}
                placements={data.placements}
                axes={data.axes}
                mapKey={data.mapKey}
                rubricAxes={data.rubricAxes}
                suggestions={pendingSuggestions(positioning)}
                positioning={positioning}
              /> : <Unavailable what="Positioning map; reload before editing" />}
            </Card>
            <MatrixCard data={data} />
          </div>
          <StageCoverageCard funnels={funnels} />
          <TimelineTeaser params={params} />
          <HooksCard data={data} />
          <ArchiveSection entity="insight" items={archived.insight} title="Archived insights" />
        </div>
      )}
    </>
  );
}

type Lens = { id: string; title: string; terms: string[] } | null;

function ThinkingPoints({ data, lens, evidenceTotal }: { data: ContextData; lens: Lens; evidenceTotal: number }) {
  // With a persona lens, insights that mention the persona's priorities gain up to
  // 15 ranking points. The stored score is untouched; this only changes the order shown.
  const ranked = data.insights
    .map((insight) => {
      const matches = lens ? lensMatches(lens.terms, [insight.title, insight.summary, ...insight.recommendedActions].join(" ")) : [];
      return { insight, matches, weighted: insight.finalScore + lensBoost(matches) };
    })
    .sort((left, right) => right.weighted - left.weighted || right.insight.finalScore - left.insight.finalScore);
  return (
    <section className="relative rounded-xl bg-surface shadow-sm ring-1 ring-line">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="text-sm font-medium text-ink">Thinking points</h2>
        <AddThinkingPoint />
      </header>
      <div className="max-h-[32rem] overflow-y-auto p-4">
        <p className="mb-3 text-xs text-ink-muted">Your added notes are workspace-wide; company selection filters the evidence-backed insights below.</p>
        <ul className="space-y-2">
          {data.thinkingPoints.map((point) => <li key={point.id} className="rounded-lg border border-line p-3"><ManualPoint point={point} /></li>)}
          {ranked.map(({ insight, matches }) => (
            <li key={insight.id} className="flex items-start gap-1 rounded-lg border border-line p-3">
              <Link href={`/competitive-intelligence/insights/${insight.id}`} className="min-w-0 flex-1 hover:underline">
                <p className="text-sm font-medium text-ink">{insight.title}</p>
                <p className="text-sm text-ink-muted">{insight.summary}</p>
                <p className="mt-1 text-xs text-ink-muted">{insight.companyName}{data.scopeCompanies.find((company) => company.id === insight.companyId)?.category === "industry_governance" ? " · Regulatory market context" : ""} · {formatCiDate(insight.generatedAt)} · score {insight.finalScore}/100</p>
                {lens && matches.length ? <p className="mt-1 text-xs text-brand-ink">Matches {lens.title}: {matches.slice(0, 5).join(", ")}</p> : null}
              </Link>
              <DismissButton entity="insight" id={insight.id} />
            </li>
          ))}
        </ul>
        {!data.thinkingPoints.length && !ranked.length ? (
          <div className="py-6 text-center text-sm text-ink-muted">
            <p>No thinking points yet. Insights come from AI analysis of captured evidence{evidenceTotal ? `, and ${evidenceTotal} evidence item${evidenceTotal === 1 ? " is" : "s are"} captured in this scope` : ""}; nothing is generated automatically.</p>
            <p className="mt-2">
              {evidenceTotal
                ? <><Link href="/exploration?tab=evidence" className="text-brand-ink underline">Open an evidence item</Link> and choose Run AI analysis, or add your own note with + Add.</>
                : <><Link href="/dataset?tab=files" className="text-brand-ink underline">Add material in Dataset</Link> first, or add your own note with + Add.</>}
            </p>
          </div>
        ) : null}
        <p className="mt-3 text-xs text-ink-muted">Insights are ranked by rule, not by AI.{lens ? ` Re-weighted for ${lens.title}.` : ""}</p>
      </div>
    </section>
  );
}

function MatrixCard({ data }: { data: ContextData }) {
  const { columns, rows } = data.matrix;
  return (
    <Card title="Cross-competitor matrix">
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-center text-xs">
            <thead>
              <tr>
                <th />
                {columns.map((column) => <th key={column.id} scope="col" className="pb-2 font-medium"><span aria-hidden="true" className="mx-auto mb-1 block size-2 rounded-full" style={{ background: companyColor(column.id) }} />{column.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.slug}>
                  <th scope="row" className="py-1 pr-2 text-left font-normal text-ink-muted">{row.label}</th>
                  {row.cells.map((count, index) => {
                    const level = claimStrength(count);
                    return (
                      <td key={columns[index].id} className="p-0.5">
                        <div title={`${columns[index].name} · ${row.label}: ${CLAIM_STRENGTH_WORDS[level]} (${count} evidence item${count === 1 ? "" : "s"})`} className={`rounded py-1.5 tabular-nums ${heatClasses[level]}`}>{level}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="py-6 text-center text-sm text-ink-muted">No categorised competitor evidence in this scope yet.</p>}
      <p className="mt-3 text-[11px] text-ink-muted" title={CLAIM_STRENGTH_RULE}>Claim strength: 0 none, 1 weak, 2 moderate, 3 strong</p>
      <p className="mt-1 text-[11px] text-ink-muted">{CLAIM_STRENGTH_RULE} {columns.some((column) => column.isSelf) ? "Self is always shown." : "Mark a company as Self in Dataset to pin it here."}</p>
    </Card>
  );
}

/** The evidence strip moved to the Timeline tab; the overview links there. */
function TimelineTeaser({ params }: { params: Record<string, string | string[] | undefined> }) {
  return (
    <Card title="Evolution timeline" actions={<ButtonLink href={tabHref("timeline", params)} variant="text">Open timeline →</ButtonLink>}>
      <p className="text-sm text-ink-muted">Reviewed events per organisation on one time axis, with the market and regulatory context on top and upcoming dates right of Now. Evidence dates are an optional layer there.</p>
    </Card>
  );
}

function HooksCard({ data }: { data: ContextData }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-medium text-ink">Campaign hooks</h3>
      {data.hooks.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {data.hooks.slice(0, 4).map((hook) => (
            <Card key={hook.id}>
              <p className="mb-1 text-xs text-ink-muted">Against</p>
              <CompanyChip id={hook.companyId} name={hook.companyName} />
              {data.scopeCompanies.find((company) => company.id === hook.companyId)?.category === "industry_governance" ? <Pill>Regulatory market context · applicability not inferred</Pill> : null}
              <p className="mt-3 font-medium text-ink">&ldquo;{hook.title}&rdquo;</p>
              <p className="text-sm text-ink-muted">{hook.angle}</p>
              <p className="mt-2 text-xs text-ink-muted">Repackaged recommended action, not separately researched advice.</p>
              <Link href={`/competitive-intelligence/insights/${encodeURIComponent(hook.insightId)}`} className="mt-2 inline-block text-sm text-brand-ink underline">Inspect supporting insight / evidence</Link>
              <p className="mt-3"><Pill tone="info">{confidenceWord(hook.confidence)} confidence ({hook.confidence}/100)</Pill></p>
            </Card>
          ))}
        </div>
      ) : <p className="text-sm text-ink-muted">No campaign hooks for the companies in scope.</p>}
    </section>
  );
}

function DossiersCard({ data, dossiers, scope, marketContext }: { data: ContextData; dossiers: DossierSummary[] | null; scope: string | undefined; marketContext: boolean }) {
  if (!dossiers) return <Unavailable what="Company dossiers" />;
  const ids = new Set(knowledgeCompanyIds(scope, data.scopeCompanies, marketContext));
  const scoped = dossiers.filter((item) => ids.has(item.companyId));
  const composed = new Set(scoped.map((item) => item.companyId));
  const missing = data.scopeCompanies.filter((company) => ids.has(company.id) && !composed.has(company.id));
  return (
    <Card title="Company dossiers">
      <p className="mb-3 text-sm text-ink-muted">The base-knowledge view per company: who they are, what they promise, how the product works, and a graded source register. The latest version per company; sections only render when their evidence gates pass.</p>
      {scoped.length ? (
        <ul className="divide-y divide-line">
          {scoped.map((dossier) => (
            <li key={dossier.id}>
              <Link href={`/competitive-intelligence/companies/${dossier.companyId}?tab=dossier`} className="flex flex-wrap items-center justify-between gap-3 py-3 hover:bg-subtle">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{dossier.companyName}</p>
                  <p className="text-xs text-ink-muted">v{dossier.version} · composed {formatCiDate(dossier.composedAt)} · {dossier.readyCount} of {dossier.sectionCount} sections ready · {dossier.staleCount} stale · {dossier.gapCount} open gap{dossier.gapCount === 1 ? "" : "s"}</p>
                </div>
                <span className="flex flex-wrap items-center gap-1.5">
                  {dossier.companyStatus === "archived" ? <Pill tone="warning">Archived · read-only</Pill> : null}
                  {dossier.staleCount ? <Pill tone="warning">Stale sections</Pill> : null}
                  <Pill tone={dossier.compositionMode === "ai_prose" ? "info" : "neutral"}>{dossier.compositionMode === "ai_prose" ? "Cited AI prose" : "Deterministic"}</Pill>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="py-6 text-center text-sm text-ink-muted">No dossiers composed for this scope yet. Open a company and use Compose dossier on its Dossier tab.</p>}
      {missing.length ? (
        <p className="mt-3 text-xs text-ink-muted">
          Not composed yet: {missing.map((company, index) => (
            <span key={company.id}>{index ? ", " : ""}<Link href={`/competitive-intelligence/companies/${company.id}?tab=dossier`} className="text-brand-ink hover:underline">{company.name}</Link></span>
          ))}
        </p>
      ) : null}
    </Card>
  );
}

function BriefsSection({ data, archivedBriefs: archived }: { data: ContextData; archivedBriefs: ArchivedItem[] }) {
  const latest = new Map<string, (typeof data.briefs)[number]>();
  for (const brief of data.briefs) if (brief.status === "active" && !isBriefNotReady(brief) && !latest.has(brief.companyId)) latest.set(brief.companyId, brief);
  return (
    <div id="briefs" className="scroll-mt-4 space-y-4">
      <Card title="Stakeholder briefings">
        <p className="mb-3 text-sm text-ink-muted">Current outputs with a saved passing readiness check: what changed, why it matters, what to do. Readiness is frozen at composition, not a claim that old source facts remain current.</p>
        {latest.size ? (
          <ul className="divide-y divide-line">
            {[...latest.values()].map((brief) => (
              <li key={brief.companyId}>
                <Link href={`/competitive-intelligence/companies/${brief.companyId}/briefing`} className="flex items-center justify-between gap-3 py-3 hover:bg-subtle">
                  <span className="text-sm font-medium text-ink">{brief.companyName}</span>
                  <span className="text-xs text-ink-muted">As of {formatCiDate(brief.generatedAt)} →</span>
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
                  <span className="flex flex-wrap gap-1"><Pill tone={brief.status === "active" && !isBriefNotReady(brief) ? "success" : "neutral"}>{brief.status === "active" ? briefReadiness(brief).status : "superseded"}</Pill>{isBriefNotReady(brief) ? <span className="text-xs text-ink-muted">{briefReadiness(brief).missing.join(" ")}</span> : null}</span>
                </Link>
                <DismissButton entity="brief" id={brief.id} />
              </li>
            ))}
          </ul>
        ) : <p className="py-6 text-center text-sm text-ink-muted">No briefs generated. <Link href="/dataset?tab=companies" className="text-brand-ink underline">Open company inputs</Link> to inspect material and compose an evidence-backed brief. A briefing is optional, not a setup requirement.</p>}
      </Card>
      <ArchiveSection entity="brief" items={archived} title="Archived briefs" />
    </div>
  );
}

/**
 * Companies side by side across the 8 buying stages. Each cell is the share of that company's
 * evidence at the stage, so a company with more evidence does not look stronger by volume.
 */
function StageCoverageCard({ funnels }: { funnels: { id: string; name: string; isSelf: boolean; coverage: FunnelCoverage }[] }) {
  const shown = funnels.filter((funnel) => funnel.coverage.total > 0);
  const unstaged = funnels.reduce((sum, funnel) => ({ total: sum.total + funnel.coverage.total, unclassified: sum.unclassified + funnel.coverage.unclassified }), { total: 0, unclassified: 0 });
  return (
    <Card title="Content targeting stage coverage">
      <p className="mb-3 text-xs text-ink-muted">Evidence classified by the buying stage it addresses, not persona committee contributions. <Link href="/customer-journey" className="text-brand-ink underline">Compare the journey/content crosswalk</Link>.</p>
      {shown.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-center text-xs">
            <thead>
              <tr>
                <th />
                {CI_BUYING_STAGES.map(([slug, label]) => <th key={slug} scope="col" className="px-1 pb-2 font-medium">{label}</th>)}
                <th scope="col" className="px-1 pb-2 font-medium">No stage</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ id, name, isSelf, coverage }) => (
                <tr key={id}>
                  <th scope="row" className="py-1 pr-2 text-left font-normal text-ink"><CompanyChip id={id} name={isSelf ? `${name} (you)` : name} /></th>
                  {coverage.stages.map((stage) => {
                    const share = stage.count / coverage.total;
                    const level = stage.count === 0 ? 0 : share < 0.1 ? 1 : share < 0.25 ? 2 : 3;
                    return (
                      <td key={stage.slug} className="p-0.5">
                        <div title={`${name} · ${stage.label}: ${stage.count} of ${coverage.total} evidence items`} className={`rounded py-1.5 tabular-nums ${heatClasses[level]}`}>{stage.count}</div>
                      </td>
                    );
                  })}
                  <td className="p-0.5"><div className="rounded bg-subtle py-1.5 tabular-nums text-ink-muted">{coverage.unclassified}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="py-6 text-center text-sm text-ink-muted">No evidence in this scope yet, so there is no stage distribution to compare.</p>}
      {unstaged.total > 0 && unstaged.unclassified / unstaged.total >= 0.5 ? (
        <p role="status" className="mt-3 rounded-lg bg-subtle px-3 py-2 text-xs text-ink">
          {unstaged.unclassified} of {unstaged.total} evidence items have no stage yet, so this grid mostly shows &quot;No stage&quot;. It is not a finding about the content. Open an evidence item and choose Run AI analysis, or set its stage yourself, to classify it. <Link href="/exploration?tab=evidence" className="text-brand-ink underline">Open evidence</Link>
        </p>
      ) : null}
      <p className="mt-3 text-[11px] text-ink-muted">Evidence items per stage. Shade is the share of that company&apos;s evidence (under 10%, under 25%, more); it states where content sits, not how well it works. Stages come from page-address rules and AI analysis.</p>
    </Card>
  );
}

/** Pending suggestions that cover both selected axes can be drawn as one dashed dot per company. */
function pendingSuggestions(state: PositioningState | null) {
  if (!state?.selection.x || !state.selection.y) return [];
  const xSlug = state.selection.x.slug;
  const ySlug = state.selection.y.slug;
  return state.companies.flatMap((company) => {
    const x = company.proposals.find((proposal) => proposal.axisSlug === xSlug && proposal.state === "proposed" && !proposal.stale);
    const y = company.proposals.find((proposal) => proposal.axisSlug === ySlug && proposal.state === "proposed" && !proposal.stale);
    return x && y ? [{ companyId: company.id, x: x.score, y: y.score, proposalIds: [x.id, y.id] }] : [];
  });
}

const suggestionKey = (state: PositioningState | null) =>
  state ? `${state.selection.x?.slug}|${state.selection.y?.slug}|${state.companies.flatMap((company) => company.proposals.map((proposal) => `${proposal.id}:${proposal.state}`)).join(",")}` : "none";
