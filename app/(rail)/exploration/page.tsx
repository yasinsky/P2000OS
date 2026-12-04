import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { WorkingContextLink as Link } from "../../../components/rail/working-context-link";
import { AddEvidenceForm } from "../../../components/competitive-intelligence-actions";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { ArchiveSection, DismissButton } from "../../../components/rail/archive-controls";
import { PersonaSelect } from "../../../components/rail/persona-select";
import { AutoFiledControls } from "../../../components/rail/auto-filed-controls";
import { isAutoFiled } from "../../../lib/competitive-intelligence/auto-filing";
import { askSessionKey } from "../../../lib/ask-session";
import { currentWorkspace } from "../../../lib/workspace/server";
import { StatementsWorkbench } from "../../../components/rail/statements-workbench";
import { Button, Card, PageHeader, Pill, TabLinks, Unavailable, type PillTone } from "../../../components/rail/primitives";
import { StageBadge } from "../../../components/rail/stage-badge";
import { GeoPill } from "../../../components/rail/geo-pill";
import { GEO_PARAM, expandGeoScopes, geoFilterOptions, geoFilterParam, parseGeoParam } from "../../../lib/geo-view";
import { matchesGeoFilter } from "../../../lib/competitive-intelligence/geo-signals";
import { CI_BUYING_STAGES } from "../../../lib/competitive-intelligence/stage-prior";
import { describeSignalAge, signalAge } from "../../../lib/competitive-intelligence/signal-age";
import { buildChangeBrief, describeSignalDate, isBriefEmpty, MOVE_WINDOW_DAYS } from "../../../lib/competitive-intelligence/change-brief";
import { CI_SIGNAL_CLAIM_TYPES, CI_SIGNAL_RELATION_LABELS, CI_SIGNAL_RELATION_TYPES, claimTypeLabel } from "../../../lib/competitive-intelligence/signals-vocabulary";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { CI_EVIDENCE_LIBRARY_TAXONOMY } from "../../../lib/competitive-intelligence/types";
import { resolveView } from "../../../lib/dashboard-format";
import { ASSISTANT_VIEWS, EXPLORATION_TABS, retiredViewRedirect, explorationHref, exactRelationOption, groupByCompany, parseSignalFilters, signalFilterChips, signalsEmptyKind, SIGNALS_PAGE_SIZE, SIGNALS_REFINE_CAP, type ExplorationTab } from "../../../lib/exploration-view";
import { logFailure } from "../../../lib/monitoring";
import { personaTerms } from "../../../lib/personas/lens";
import { getPersonaRepository } from "../../../lib/personas/server";
import { deriveStatements, withoutDismissed } from "../../../lib/statements";
import { includesMarketContext, knowledgeCompanyIds, SCOPE_PARAM, toScopeCompany, type ScopeCompany } from "../../../lib/scope";
import { parseStatementFilters } from "../../../lib/statement-filters";
import { pageOffset, paramsHref } from "../../../lib/result-page";
import { ResultPagination } from "../../../components/rail/result-pagination";
import { AssistantPanel } from "../../../components/rail/assistant-panel";
import { AssistantQuestionsPanel } from "../../../components/rail/assistant-questions-panel";
import { FrameworksPanel } from "../../../components/rail/frameworks-panel";
import { RegulatorsChat } from "../../../components/rail/regulators-chat";
import { buildQuestions } from "../../../lib/competitive-intelligence/assistant-questions";
import { GAP_WINDOW_MONTHS, runGapCheck } from "../../../lib/competitive-intelligence/gap-check";
import { getOnboardingService } from "../../../lib/competitive-intelligence/onboarding-server";
import { MarketContextControl } from "../../../components/rail/market-context-control";

export const metadata: Metadata = { title: "Exploration" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const tabLabels: Record<ExplorationTab, string> = { statements: "Ask", evidence: "Evidence", signals: "Signals" };
const inputClass = "h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink placeholder:text-ink-muted";

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function safe<T>(name: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    logFailure("page", `exploration.${name}`, error);
    return null;
  }
}

const processingTone = (status: string): PillTone => (status === "completed" ? "success" : status === "unresolved" ? "warning" : "neutral");

export default async function ExplorationPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const moved = retiredViewRedirect({ view: single(params.view), scope: single(params.scope) });
  if (moved) redirect(moved);
  const tab = resolveView(EXPLORATION_TABS, params.tab);
  const scope = single(params.scope);
  const personas = tab === "statements"
    ? (await safe("personas", () => getPersonaRepository().list())) ?? []
    : [];
  const persona = personas.find((item) => item.id === single(params.persona)) ?? null;
  return (
    <>
      <PageHeader
        title="Exploration"
        description="Search the preserved evidence, with every result traceable to its original source."
        actions={tab === "statements" ? <PersonaSelect personas={personas.map((item) => ({ id: item.id, title: item.title }))} selectedId={single(params.persona)} /> : undefined}
      />
      <TabLinks label="Exploration sources" tabs={EXPLORATION_TABS.map((id) => ({ href: explorationHref({ tab: id, scope, persona: persona?.id, marketContext: includesMarketContext(params.market), evidence: single(params.evidence) }), label: tabLabels[id], active: id === tab }))} />
      <MarketContextControl path="/exploration" params={params} />
      {single(params.evidence) ? <p className="text-sm text-ink-muted">Filtered to one captured source. <Link prefetch={false} href={`/competitive-intelligence/evidence/${encodeURIComponent(single(params.evidence)!)}`} className="text-brand-ink underline">Open source</Link> · <Link prefetch={false} href={explorationHref({ tab, scope, marketContext: includesMarketContext(params.market) })} className="text-brand-ink underline">Clear source filter</Link>. Archived/duplicate sources have no eligible Statements; regulatory context must be included to read regulator text.</p> : null}
      <div className="mt-6 space-y-6">
        {tab === "statements" ? <StatementsTab params={params} scope={scope} lens={persona ? { title: persona.title, terms: personaTerms(persona) } : null} /> : null}
        {tab === "evidence" ? <EvidenceTab params={params} scope={scope} /> : null}
        {tab === "signals" ? <SignalsTab params={params} scope={scope} /> : null}
      </div>
    </>
  );
}

async function StatementsTab({ params, scope, lens }: { params: Record<string, string | string[] | undefined>; scope: string | undefined; lens: { title: string; terms: string[] } | null }) {
  const repository = getCiRepository();
  const [companies, archivedStatements] = await Promise.all([
    safe("statement_companies", () => repository.listCompanies({ includeArchived: true })),
    safe("statement_archive", () => repository.listArchived("statement")),
  ]);
  if (!companies) return <Unavailable what="Statements" />;
  const scopeCompanies: ScopeCompany[] = companies.map(toScopeCompany);
  const sourcePage = await safe("statement_sources", () => repository.listStatementSourcesPage({
    companyIds: knowledgeCompanyIds(scope, scopeCompanies, includesMarketContext(params.market)), limit: 60, offset: pageOffset(params.page, 60),
    ...(single(params.evidence) ? { evidenceIds: [single(params.evidence)!] } : {}),
  }));
  if (!sourcePage) return <Unavailable what="Statements" />;
  const visible = sourcePage.items;
  const dismissed = (await safe("statement_dismissals", () => repository.listDismissedStatementIds(visible.map((source) => source.id)))) ?? new Set<string>();
  const statements = withoutDismissed(deriveStatements(visible), dismissed);
  // Before migration 0024 exists the table is missing; the page must still work, just unlabelled.
  const withStatements = new Set(statements.map((statement) => statement.evidenceId));
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const item = single(value);
    if (item !== undefined) query.set(key, item);
  }
  const initialFilters = parseStatementFilters(query);
  const now = new Date();
  const since = new Date(now);
  since.setUTCMonth(since.getUTCMonth() - GAP_WINDOW_MONTHS);
  const [coverage, gapRows, unsure, answered] = await Promise.all([
    safe("gap_coverage", () => getOnboardingService().coverage()),
    safe("gap_evidence", () => repository.listGapEvidence(since.toISOString())),
    safe("unsure_items", () => repository.listUnsureItems()),
    safe("answered_questions", () => repository.listAnsweredQuestionKeys()),
  ]);
  const active = companies.filter((company) => company.status === "active");
  const tracked = active.filter((company) => company.category === "competitor");
  const check = coverage && gapRows ? runGapCheck({ companies: tracked, coverage, rows: gapRows, now }) : null;
  const questions = buildQuestions({ unsure: unsure ?? [], gaps: check?.companies.flatMap((company) => company.gaps) ?? [], answered: answered ?? new Set() });
  const regulators = active.filter((company) => company.category === "industry_governance");
  const chat = (
    <>
      <p className="text-xs text-ink-muted">Filters and chat use this page plus any reviewed gap-search sources loaded in this session. The source picker lists only documents with eligible, non-dismissed statements. Statements are derived from up to the first 30,000 characters and 60 eligible sentences per source; they are not an exhaustive reading of each document.</p>
      <StatementsWorkbench
        key={JSON.stringify([initialFilters, scope, includesMarketContext(params.market), single(params.evidence)])}
        initialFilters={initialFilters}
        returnHref={`/exploration?${query}`}
        scope={scope}
        marketContext={includesMarketContext(params.market)}
        sessionKey={askSessionKey(currentWorkspace().id, scope, single(params.evidence))}
        sources={visible.filter((source) => withStatements.has(source.id)).map((source) => ({ id: source.id, title: source.title, companyId: source.companyId, companyName: source.companyName }))}
        statements={statements}
        companies={scopeCompanies}
        lens={lens}
      />
      <ResultPagination card page={sourcePage} href={paramsHref("/exploration", params)} label="Statement sources" />
      <ArchiveSection entity="statement" items={archivedStatements ?? []} title="Archived statements" />
    </>
  );
  const requested = ASSISTANT_VIEWS.find((view) => view === single(params.view));
  return (
    <AssistantPanel
      initialView={requested ?? "chat"}
      questionCount={questions.length}
      views={{
        chat,
        regulators: regulators.length ? <RegulatorsChat regulators={regulators.map((regulator) => ({ id: regulator.id, name: regulator.name }))} /> : <Card><p className="text-sm text-ink-muted">No regulators are tracked yet.</p></Card>,
        questions: <AssistantQuestionsPanel questions={questions} />,
        frameworks: <FrameworksPanel companies={tracked.map((company) => ({ id: company.id, name: company.name, isSelf: company.isSelf }))} />,
      }}
    />
  );
}

async function EvidenceTab({ params, scope }: { params: Record<string, string | string[] | undefined>; scope: string | undefined }) {
  const q = single(params.q)?.trim() || undefined;
  const category = single(params.category) || undefined;
  const showArchived = single(params.showArchived) === "1";
  const repository = getCiRepository();
  const [companies, archivedEvidence] = await Promise.all([
    safe("companies", () => repository.listCompanies({ includeArchived: showArchived })),
    safe("evidence_archive", () => repository.listArchived("evidence")),
  ]);
  if (!companies) return <Unavailable what="The evidence library" />;
  const scopeCompanies: ScopeCompany[] = companies.map(toScopeCompany);
  const evidencePage = await safe("evidence", () => repository.listEvidencePage({
    query: q, category, limit: 100, includeArchived: showArchived,
    companyIds: knowledgeCompanyIds(scope, scopeCompanies, includesMarketContext(params.market)), offset: pageOffset(params.page, 100), evidenceId: single(params.evidence),
  }));
  if (!evidencePage) return <Unavailable what="The evidence library" />;
  const visible = evidencePage.items;
  const groups = groupByCompany(visible);
  const base = { tab: "evidence" as const, q, showArchived, scope, marketContext: includesMarketContext(params.market), evidence: single(params.evidence) };
  return (
    <>
      <Card title="Search and filter">
        <form method="get" className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="tab" value="evidence" />
          {scope ? <input type="hidden" name={SCOPE_PARAM} value={scope} /> : null}
          {!includesMarketContext(params.market) ? <input type="hidden" name="market" value="0" /> : null}
          {single(params.evidence) ? <input type="hidden" name="evidence" value={single(params.evidence)} /> : null}
          {category ? <input type="hidden" name="category" value={category} /> : null}
          <input name="q" defaultValue={q} placeholder="Search titles and normalized text" aria-label="Search evidence" className={`${inputClass} min-w-64 flex-1`} />
          <label className="flex items-center gap-2 text-sm text-ink-muted"><input type="checkbox" name="showArchived" value="1" defaultChecked={showArchived} />Show archived</label>
          <Button type="submit">Search</Button>
        </form>
        <nav aria-label="Evidence category" className="mt-3 flex flex-wrap gap-1.5">
          {[["", "All"], ...CI_EVIDENCE_LIBRARY_TAXONOMY].map(([slug, label]) => (
            <Link prefetch={false}
              key={slug || "all"}
              href={explorationHref({ ...base, category: slug || undefined })}
              aria-current={(category ?? "") === slug ? "true" : undefined}
              className={`rounded-full px-3 py-1 text-xs ${(category ?? "") === slug ? "bg-brand-tint font-medium text-brand-ink" : "bg-subtle text-ink-muted hover:text-ink"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <p className="mt-3 text-xs text-ink-muted">{visible.length} matching evidence version{visible.length === 1 ? "" : "s"}. Every captured version keeps its original, normalized derivative, hashes and retrieval history.</p>
      </Card>
      {groups.length ? groups.map((group) => (
        <Card key={group.companyId} title={`${group.companyName}${companies.find((company) => company.id === group.companyId)?.category === "industry_governance" ? " · Regulatory market context" : ""} · ${group.rows.length} version${group.rows.length === 1 ? "" : "s"}`} actions={group.rows[0].companyStatus === "archived" ? <Pill>Archived · read-only</Pill> : undefined}>
          <ul className="divide-y divide-line">
            {group.rows.map((item) => (
              <li key={item.id} id={`evidence-${item.id}`} className="flex scroll-mt-24 items-start gap-2">
                <Link prefetch={false} anchor={`evidence-${item.id}`} href={`/competitive-intelligence/evidence/${item.id}`} className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-3 py-3 hover:bg-subtle">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{item.title}</p>
                    <p className="text-xs text-ink-muted">Version {item.versionNumber} · {formatCiDate(item.publishedAt ?? item.retrievedAt)}{item.duplicateOfId ? " · exact duplicate linked" : ""}</p>
                    {item.categories.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">{item.categories.slice(0, 4).map((name) => <Pill key={name}>{name}</Pill>)}</div> : null}
                  </div>
                  <Pill tone={processingTone(item.processingStatus)}>{item.processingStatus.replaceAll("_", " ")}</Pill>
                </Link>
                {item.companyStatus === "archived" ? null : <div className="py-3"><DismissButton entity="evidence" id={item.id} /></div>}
              </li>
            ))}
          </ul>
        </Card>
      )) : (
        <Card><p className="py-6 text-center text-sm text-ink-muted">No evidence matches. Adjust the filters, or submit the first item below.</p></Card>
      )}
      <ResultPagination card page={evidencePage} href={paramsHref("/exploration", params)} label="Evidence" />
      <ArchiveSection entity="evidence" items={archivedEvidence ?? []} title="Archived evidence" />
      <div id="capture">
        <Card title="Submit plain-text evidence">
          <p className="mb-3 text-sm text-ink-muted">For public content you already have permission to use.</p>
          <AddEvidenceForm companies={companies} />
        </Card>
      </div>
    </>
  );
}

async function SignalsTab({ params, scope }: { params: Record<string, string | string[] | undefined>; scope: string | undefined }) {
  const filters = parseSignalFilters({
    company: single(params.company), claimType: single(params.claimType), stage: single(params.stage), relation: single(params.relation), linked: single(params.linked),
  });
  const repository = getCiRepository();
  const companies = await safe("signal_companies", () => repository.listCompanies());
  if (!companies) return <Unavailable what="Signals (apply migration 0031 first)" />;
  const scopeCompanies: ScopeCompany[] = companies.map(toScopeCompany);
  const geoScopes = parseGeoParam(params[GEO_PARAM]);
  const geoPrefilter = geoScopes.length ? { geoMarkets: expandGeoScopes(geoScopes), geoUnknown: geoScopes.includes("unknown") } : {};
  const base = {
    ...filters, ...geoPrefilter, companyIds: knowledgeCompanyIds(scope, scopeCompanies, includesMarketContext(params.market)), evidenceId: single(params.evidence), id: single(params.signal),
  };
  const offset = pageOffset(params.signalPage, SIGNALS_PAGE_SIZE);
  // The market refinement judges conflicts and weak hints per signal, so it runs before the page boundary:
  // otherwise a page could be short, or the refined total wrong. A failed refinement falls back to the prefilter.
  let refined: { ids: string[]; capped: boolean } | null = null;
  if (geoScopes.length) {
    refined = await safe("signal_refine", async () => {
      const refs = await repository.signals.listSignalRefs(base, SIGNALS_REFINE_CAP);
      const resolved = await repository.geo.resolveSignals(refs);
      return { ids: refs.filter((ref) => matchesGeoFilter(resolved.get(ref.id)!, geoScopes)).map((ref) => ref.id), capped: refs.length >= SIGNALS_REFINE_CAP };
    });
  }
  const total = refined ? refined.ids.length : await safe("signal_count", () => repository.signals.countSignals(base));
  const loaded = await safe("signals", () => refined
    ? (refined.ids.slice(offset, offset + SIGNALS_PAGE_SIZE).length ? repository.signals.listSignals({ ids: refined.ids.slice(offset, offset + SIGNALS_PAGE_SIZE), limit: SIGNALS_PAGE_SIZE }) : Promise.resolve([]))
    : repository.signals.listSignals({ ...base, limit: SIGNALS_PAGE_SIZE, offset }));
  if (!loaded) return <Unavailable what="Signals (apply migration 0031 first)" />;
  // Market affinity per signal; a failure (migration 0060 not applied) only drops the pills.
  const geo = await safe("signal_geo", () => repository.geo.resolveSignals(loaded.map((signal) => ({ id: signal.id, companyId: signal.companyId }))));
  const visible = loaded;
  const signalsPage = total === null ? null : { items: loaded, total, offset, limit: SIGNALS_PAGE_SIZE };
  // Age and whether the cited pages still say it; a failure only drops the age line.
  const ages = await safe("signal_ages", async () => {
    const now = new Date();
    const byCompany = await Promise.all([...new Set(visible.map((signal) => signal.companyId))].map((companyId) => repository.signals.listSignalOccurrences(companyId)));
    return new Map(byCompany.flatMap((occurrences) => [...occurrences.entries()]).map(([id, items]) => [id, signalAge(items, now)] as const));
  });
  // Products and accepted partners each signal names; a failure only drops the chips.
  const links = await safe("signal_links", async () => {
    const found = await repository.entities.listLinks("signal", visible.map((signal) => signal.id));
    const bySignal = new Map<string, typeof found>();
    for (const link of found) bySignal.set(link.subjectId, [...(bySignal.get(link.subjectId) ?? []), link]);
    return bySignal;
  });
  // How the same topics stand across the other companies; a failure only drops the brief.
  const peers = await safe("signal_topic_peers", async () => {
    const topics = [...new Set(visible.flatMap((signal) => signal.relations.filter((item) => item.relationType === "taxonomy_term").map((item) => item.value)))];
    const regulations = [...new Set([...(links?.values() ?? [])].flat().filter((link) => link.entityKind === "regulation").map((link) => link.entityName))];
    const [byTopic, byRegulation] = await Promise.all([repository.signals.listTopicPeers(topics), repository.signals.listRegulationPeers(regulations)]);
    return [...byTopic, ...byRegulation];
  });
  const selfId = companies.find((company) => company.isSelf)?.id ?? null;
  const briefs = new Map(visible.map((signal) => [signal.id, buildChangeBrief(
    { id: signal.id, companyId: signal.companyId, claimType: signal.claimType, relations: signal.relations, links: links?.get(signal.id) ?? [] }, peers ?? [], selfId)] as const));
  const relation = single(params.relation);
  const signalsHref = (omit: Array<"company" | "claimType" | "stage" | "relation" | "geo" | "evidence" | "signal" | "linked"> = []) => {
    const drop = new Set(omit);
    const keep = (key: typeof omit[number], value: string | undefined) => (drop.has(key) ? undefined : value);
    const url = explorationHref({
      tab: "signals", scope, marketContext: includesMarketContext(params.market),
      company: keep("company", filters.companyId), claimType: keep("claimType", filters.claimType ? String(filters.claimType) : undefined),
      stage: keep("stage", filters.stage), relation: keep("relation", relation), geo: keep("geo", geoFilterParam(geoScopes) ?? undefined),
      evidence: keep("evidence", single(params.evidence)), linked: keep("linked", single(params.linked)),
    });
    return drop.has("signal") || !single(params.signal) ? url : `${url}&signal=${encodeURIComponent(single(params.signal)!)}`;
  };
  const exactRelation = exactRelationOption(relation, (type) => CI_SIGNAL_RELATION_LABELS[type as keyof typeof CI_SIGNAL_RELATION_LABELS]);
  const chips = signalFilterChips({
    companyName: filters.companyId ? companies.find((company) => company.id === filters.companyId)?.name ?? filters.companyId : null,
    claimType: filters.claimType, stageLabel: filters.stage ? CI_BUYING_STAGES.find(([slug]) => slug === filters.stage)?.[1] ?? filters.stage : null,
    relation: relation ?? null, relationLabel: relation ? (exactRelation?.label ?? `Relation: ${CI_SIGNAL_RELATION_LABELS[relation as keyof typeof CI_SIGNAL_RELATION_LABELS] ?? relation}`) : null,
    geoLabel: geoScopes.length ? geoScopes.join(", ") : null, evidenceTitle: single(params.evidence) ? "one evidence item" : null, signalId: single(params.signal) ?? null,
    linkedLabel: filters.entityKind ? `Linked ${filters.entityKind}: ${[...(links?.values() ?? [])].flat().find((link) => link.entityId === filters.entityId)?.entityName ?? filters.entityId}` : null,
  });
  const narrowed = chips.length > 0 || Boolean(scope);
  return (
    <>
      <Card title="Filter signals">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="tab" value="signals" />
          {scope ? <input type="hidden" name={SCOPE_PARAM} value={scope} /> : null}
          {!includesMarketContext(params.market) ? <input type="hidden" name="market" value="0" /> : null}
          {single(params.evidence) ? <input type="hidden" name="evidence" value={single(params.evidence)} /> : null}
          <label className="flex flex-col gap-1 text-xs text-ink-muted">Organisation
            <select name="company" defaultValue={filters.companyId ?? ""} className={inputClass}>
              <option value="">All organisations</option>
              {companies.filter((company) => company.status === "active").map((company) => <option key={company.id} value={company.id}>{company.name}{company.category === "industry_governance" ? " · Regulatory context" : ""}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-muted">Claim type
            <select name="claimType" defaultValue={filters.claimType ? String(filters.claimType) : ""} className={inputClass}>
              <option value="">Any</option>
              {CI_SIGNAL_CLAIM_TYPES.map(([value, label]) => <option key={value} value={value}>{value} · {label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-muted">Content targeting stage
            <select name="stage" defaultValue={filters.stage ?? ""} className={inputClass}>
              <option value="">Any</option>
              {CI_BUYING_STAGES.map(([slug, label]) => <option key={slug} value={slug}>{label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-muted">Relation
            <select name="relation" defaultValue={relation ?? ""} className={inputClass}>
              <option value="">Any</option>
              {exactRelation ? <option value={exactRelation.value}>{exactRelation.label}</option> : null}
              {CI_SIGNAL_RELATION_TYPES.map((type) => <option key={type} value={type}>{CI_SIGNAL_RELATION_LABELS[type]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-muted">Market
            <select name={GEO_PARAM} defaultValue={geoFilterParam(geoScopes) ?? ""} className={inputClass}>
              <option value="">Any market</option>
              {geoFilterOptions().states.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              <optgroup label="Regions">{geoFilterOptions().regions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</optgroup>
              <optgroup label="Countries">{geoFilterOptions().countries.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</optgroup>
            </select>
          </label>
          <Button type="submit" variant="outlined">Apply</Button>
          <Link prefetch={false} href={signalsHref(["company", "claimType", "stage", "relation", "geo", "evidence", "signal", "linked"])} className="text-sm text-brand-ink hover:underline">Clear filters</Link>
        </form>
        {chips.length ? (
          <ul aria-label="Active filters" className="mt-3 flex flex-wrap gap-2">
            {chips.map((chip) => <li key={chip.key}><Link prefetch={false} href={signalsHref([chip.key])} aria-label={`Remove filter ${chip.label}`} className="rounded-full bg-brand-tint px-2.5 py-0.5 text-xs text-brand-ink hover:underline">{chip.label} ×</Link></li>)}
          </ul>
        ) : null}
      </Card>
      {signalsPage ? (
        <>
          {refined?.capped ? <p className="text-xs text-warning">More than {SIGNALS_REFINE_CAP} signals matched before the market filter; only the first {SIGNALS_REFINE_CAP} were checked. Narrow the other filters to be sure nothing is left out.</p> : null}
          {geoScopes.length && !refined ? <p className="text-xs text-warning">The market could not be refined, so these results use the stored market tags only and may include signals that conflict with it.</p> : null}
        </>
      ) : <Unavailable what="The Signals total" />}
      {visible.length ? (
        <ul className="space-y-4" aria-label="Accepted signals">
          {visible.map((signal) => (
            <li key={signal.id} id={`signal-${signal.id}`} className="scroll-mt-24">
              <Card>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone="info">{signal.companyName}</Pill>
                  {companies.find((company) => company.id === signal.companyId)?.category === "industry_governance" ? <Pill>Regulatory market context</Pill> : null}
                  {(links?.get(signal.id) ?? []).map((link) => <Link prefetch={false} key={`${link.entityKind}:${link.entityId}`} href={explorationHref({ tab: "signals", scope, marketContext: includesMarketContext(params.market), linked: `${link.entityKind}:${link.entityId}` })} title="Show every signal linked to this"><Pill tone={link.entityKind === "partner" ? "success" : link.entityKind === "regulation" ? "warning" : "info"}>{link.entityKind === "partner" ? "Partner" : link.entityKind === "regulation" ? "Regulation" : link.entityKind === "format" ? "Format" : link.entityKind === "certification" ? "Certification" : "Product"} · {link.entityName}</Pill></Link>)}
                  {isAutoFiled(signal) ? <AutoFiledControls entity="signal" id={signal.id} /> : null}
                </div>
                <p className="mt-3 text-base text-ink">{signal.statement}</p>
                {signal.evidence.length ? (
                  <p className="mt-2 text-xs">
                    <Link prefetch={false} className="inline-block py-1 text-brand-ink underline" href={`/competitive-intelligence/personas?evidence=${encodeURIComponent(signal.evidence[0].evidenceId)}&signal=${encodeURIComponent(signal.id)}`}>Suggest persona update</Link>
                    <span className="text-ink-muted"> · Opens a proposal for a buyer persona, prefilled from this signal and its quote. Nothing changes until you review it.</span>
                  </p>
                ) : null}
                <details className="mt-3" open={Boolean(single(params.signal) || single(params.evidence))}>
                  <summary className="cursor-pointer text-sm text-brand-ink">Details, relations and evidence ({signal.evidence.length})</summary>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Pill>Claim type {signal.claimType} · {claimTypeLabel(signal.claimType)}</Pill>
                    <GeoPill resolved={geo?.get(signal.id)} />
                    {signal.stageAi || signal.stagePrior ? <StageBadge slug={signal.stageAi ?? signal.stagePrior} muted /> : null}
                    <Pill tone={signal.occurrenceCount > 1 ? "success" : "neutral"}>{signal.occurrenceCount} occurrence{signal.occurrenceCount === 1 ? "" : "s"}</Pill>
                    {ages?.get(signal.id)?.datedBy ? <Pill tone={ages.get(signal.id)?.status === "missing" ? "warning" : "neutral"}>{describeSignalAge(ages.get(signal.id)!)}</Pill> : null}
                    {signal.state === "edited" ? <Pill>Edited by a reviewer</Pill> : null}
                  </div>
                {signal.relations.length ? (
                  <p className="mt-2 flex flex-wrap gap-1.5">
                    {signal.relations.map((item) => (
                      <Link prefetch={false}
                        key={`${item.relationType}-${item.value}`}
                        href={explorationHref({ tab: "signals", scope, marketContext: includesMarketContext(params.market), evidence: single(params.evidence), relation: `${item.relationType}:${item.value}`, geo: geoFilterParam(geoScopes) })}
                        className="rounded-full bg-subtle px-2.5 py-0.5 text-xs text-ink-muted hover:bg-brand-tint"
                      >
                        {CI_SIGNAL_RELATION_LABELS[item.relationType]}: {item.value}
                      </Link>
                    ))}
                  </p>
                ) : null}
                {(() => {
                  const brief = briefs.get(signal.id);
                  if (!brief || isBriefEmpty(brief)) return null;
                  return (
                    <dl className="mt-3 space-y-1 rounded-md bg-subtle px-3 py-2 text-sm text-ink-muted">
                      {brief.forWhom.length ? <div><dt className="inline font-medium text-ink">For: </dt><dd className="inline">{brief.forWhom.join(", ")}</dd></div> : null}
                      {brief.names ? <div><dt className="inline font-medium text-ink">Names: </dt><dd className="inline">{brief.names}</dd></div> : null}
                      {brief.dated ? <div><dt className="inline font-medium text-ink">Date: </dt><dd className="inline">{describeSignalDate(brief.dated)}{brief.move ? `, compared with moves within ${MOVE_WINDOW_DAYS} days` : ", no day to compare moves on"}</dd></div> : null}
                      {brief.compares.map((item) => (
                        <div key={item.topic}>
                          <dt className="inline font-medium text-ink">{item.topic}: </dt>
                          <dd className="inline">
                            {[
                              item.others.length ? `also in ${item.others.slice(0, 4).map((other) => other.name).join(", ")}${item.others.length > 4 ? ` and ${item.others.length - 4} more` : ""}` : "no other company yet",
                              item.selfHas === null ? "" : item.selfHas ? "your company has it" : "your company has no signal on it",
                              item.position ?? "",
                            ].filter(Boolean).join(" · ")}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  );
                })()}
                  <p className="mt-3 text-sm font-medium text-ink">Evidence spans</p>
                  <ul className="mt-2 space-y-2">
                    {signal.evidence.map((span) => (
                      <li key={`${span.evidenceId}-${span.spanId}`} className="text-sm text-ink-muted">
                        <Link prefetch={false} anchor={`signal-${signal.id}`} className="text-link" href={`/competitive-intelligence/evidence/${span.evidenceId}`}>{span.evidenceTitle || span.evidenceId}</Link>
                        {span.isOccurrence ? <> · <span>occurrence</span></> : null}
                        <blockquote className="mt-1 border-l-2 border-line-strong pl-3">“{span.excerpt}”</blockquote>
                      </li>
                    ))}
                  </ul>
                </details>
              </Card>
            </li>
          ))}
        </ul>
      ) : (
        <Card>
          <p className="text-sm text-ink-muted">
            {signalsEmptyKind(narrowed) === "no_match"
              ? `No accepted signals match${chips.length ? " these filters" : ""}${scope ? " in the current scope" : ""}.`
              : "No accepted signals yet. Signals are proposed during a company scan or with Find signals in evidence on a company page, then appear here once you accept them in the review queue."}
          </p>
          {signalsEmptyKind(narrowed) === "no_match" ? (
            <p className="mt-2 flex flex-wrap gap-3 text-sm">
              {chips.length ? <Link prefetch={false} href={signalsHref(["company", "claimType", "stage", "relation", "geo", "evidence", "signal", "linked"])} className="text-brand-ink underline">Clear filters</Link> : null}
              {scope ? <Link prefetch={false} href={explorationHref({ tab: "signals", marketContext: includesMarketContext(params.market) })} className="text-brand-ink underline">Show all organisations</Link> : null}
            </p>
          ) : null}
        </Card>
      )}
      {signalsPage ? <ResultPagination card page={signalsPage} href={paramsHref("/exploration", params)} pageKey="signalPage" label="Signals" /> : null}
    </>
  );
}
