import type { Metadata } from "next";
import { reviewCountLabel } from "../../../lib/competitive-intelligence/profile-review-queue";
import { WorkingContextLink as Link } from "../../../components/rail/working-context-link";
import { ApiActionButton, CaptureSourceButton, CompanyProfileScanAction } from "../../../components/competitive-intelligence-actions";
import { CompanyLogo } from "../../../components/company-logo";
import { LocalDateTime } from "../../../components/local-datetime";
import { ArchiveSection, DismissButton } from "../../../components/rail/archive-controls";
import { DatasetActions } from "../../../components/rail/dataset-actions";
import { isAdmin } from "../../../lib/workspace/server";
import { FilesWorkbench } from "../../../components/rail/files-workbench";
import { CaptureToolControl } from "../../../components/rail/capture-tool-control";
import { BackfillButton } from "../../../components/rail/backfill-button";
import { SourceRegisterTable } from "../../../components/rail/source-register-table";
import { IDENTITY_CONFIRMED_NOTE, sourceRowAction } from "../../../lib/competitive-intelligence/source-identity";
import { ScanFrequencyCard } from "../../../components/rail/scan-frequency-card";
import { loadScanRecommendations } from "../../../lib/competitive-intelligence/scan-recommendation-server";
import { CoverageGrid } from "../../../components/rail/coverage-grid";
import { OnboardingChecklistCard } from "../../../components/rail/onboarding/checklist-card";
import { SelfToggle } from "../../../components/rail/self-toggle";
import { ButtonLink, Card, PageHeader, Pill, StatTile, TabLinks, Unavailable, buttonClass, type PillTone } from "../../../components/rail/primitives";
import { markDuplicates } from "../../../lib/dataset-files";
import { getDossierRepository } from "../../../lib/competitive-intelligence/dossier-server";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { getOnboardingService } from "../../../lib/competitive-intelligence/onboarding-server";
import type { CiCompanyPortfolioSummary, CiOrganisationCategory, CiTaxonomySlug } from "../../../lib/competitive-intelligence/types";
import { DATASET_TABS, datasetHref, filterByScope, type DatasetTab } from "../../../lib/dataset-view";
import { resolveView } from "../../../lib/dashboard-format";
import { getPersonaRepository } from "../../../lib/personas/server";
import { pendingDecisionLabel, sharedKnowledge, validationClaimLabel } from "../../../lib/personas/knowledge";
import { logFailure } from "../../../lib/monitoring";
import { scopedCompanyIds, toScopeCompany, type ScopeCompany } from "../../../lib/scope";
import { pageOffset, paramsHref } from "../../../lib/result-page";
import { ResultPagination } from "../../../components/rail/result-pagination";
import { stalledWorkHint } from "../../../lib/problem-hints";
import { RegulatorsTab } from "./regulators-tab";
import { DiscoveryCoverage } from "../../../components/rail/discovery-coverage";
import { DiscoveryWorkstreamCard } from "../../../components/rail/discovery-workstream-card";
import { loadDiscoveryCards } from "../../../lib/competitive-intelligence/discovery/cards-server";
import { isWaiting } from "../../../lib/competitive-intelligence/discovery/lifecycle";
import { loadDiscoveryCoverage } from "../../../lib/competitive-intelligence/discovery/coverage-server";
import { coverageSummary } from "../../../lib/competitive-intelligence/discovery/maintenance";
import { GapCheckPanel } from "../../../components/rail/gap-check-panel";
import { GapResearchProvider } from "../../../components/rail/gap-research";
import { splitGapsForGrid } from "../../../lib/competitive-intelligence/gap-check";
import { CI_CHECKLIST_SOURCE_CLASSES } from "../../../lib/competitive-intelligence/onboarding-vocabulary";
import { loadGapCheck } from "../../../lib/competitive-intelligence/gap-check-server";
import { CI_SOURCE_CLASSES } from "../../../lib/competitive-intelligence/types";
import { REGISTER_STATE_LABELS } from "../../../lib/competitive-intelligence/source-register";

export const metadata: Metadata = { title: "Dataset" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const tabLabels: Record<DatasetTab, string> = { files: "Files", companies: "Companies", sources: "Sources", personas: "Personas", regulators: "Regulators" };

const importantCategories: Record<CiOrganisationCategory, CiTaxonomySlug[]> = {
  competitor: ["product", "pricing", "partnership"],
  industry_governance: ["publication", "standards-guidance", "consultation", "regulatory-announcement", "affiliation", "related-entity", "event-deadline"],
};
const evidenceLabels: Partial<Record<CiTaxonomySlug, string>> = {
  product: "Product", pricing: "Pricing", partnership: "Partnerships", publication: "Publications",
  "standards-guidance": "Standards & guidance", consultation: "Consultations", "regulatory-announcement": "Regulatory updates",
  affiliation: "Affiliations", "related-entity": "Related bodies", "event-deadline": "Events & deadlines",
};

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function safe<T>(name: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    logFailure("page", `dataset.${name}`, error);
    return null;
  }
}

function companyStatus(company: CiCompanyPortfolioSummary): { label: string; tone: PillTone } {
  if (company.status === "archived") return { label: "Archived", tone: "neutral" };
  if (company.scanState === "scanning") return { label: "Scanning", tone: "info" };
  if (company.scanState === "failed") return { label: "Failed", tone: "danger" };
  if (company.scanState === "unscanned") return { label: "Unscanned", tone: "warning" };
  return { label: "Active", tone: "success" };
}

export default async function DatasetPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tab = resolveView(DATASET_TABS, params.tab);
  const category: CiOrganisationCategory = single(params.category) === "industry_governance" ? "industry_governance" : "competitor";
  const showArchived = single(params.showArchived) === "1";
  const scope = single(params.scope);
  const repository = getCiRepository();
  const scopeCompanies: ScopeCompany[] = (await safe("scope", () => repository.listCompanies({ includeArchived: true })))?.map(toScopeCompany) ?? [];
  const files = await safe("files_attention", () => repository.listDatasetFilesPage({ companyIds: scopedCompanyIds(scope, scopeCompanies), attentionOnly: true, limit: 1 }));
  const issueCounts = await safe("issues", () => repository.getIssueCounts());
  const fileAttention = files?.total ?? 0;
  const openIssues = issueCounts ? issueCounts.source + issueCounts.scan + issueCounts.analysis : 0;
  const base = { category, showArchived, attention: false, scope };
  const onboarding = await safe("onboarding", () => getOnboardingService().status());
  const sourcesView = single(params.view) === "coverage" ? "coverage" : "list";
  return (
    <>
      <OnboardingChecklistCard status={onboarding} />
      <PageHeader
        title="Dataset"
        description="Files, companies, sources, buyer personas and regulators in one place."
        actions={fileAttention ? (
          <Link prefetch={false} href={datasetHref({ tab: "files", attention: true, scope })} className="inline-flex items-center gap-2 rounded-full bg-warning-tint px-3 py-1.5 text-sm font-medium text-warning">
            {fileAttention} file{fileAttention === 1 ? "" : "s"} need{fileAttention === 1 ? "s" : ""} attention
          </Link>
        ) : openIssues ? (
          <Link prefetch={false} href="/competitive-intelligence/issues" title="Open faults and blocked sources for active companies. Operations awaiting your review are counted separately in the header." className="inline-flex items-center gap-2 rounded-full bg-subtle px-3 py-1.5 text-sm text-ink-muted hover:text-ink">
            {openIssues} open issue{openIssues === 1 ? "" : "s"} · Issue Center
          </Link>
        ) : undefined}
      />
      <TabLinks label="Dataset sections" tabs={DATASET_TABS.map((id) => ({ href: datasetHref({ ...base, tab: id }), label: tabLabels[id], active: id === tab }))} />
      <div className="mt-6 space-y-6">
        {tab === "files" ? <FilesTab params={params} attention={params.attention === "1"} scope={scope} scopeCompanies={scopeCompanies} /> : null}
        {tab === "companies" ? <CompaniesTab category={category} showArchived={showArchived} scope={scope} scopeCompanies={scopeCompanies} /> : null}
        {tab === "sources" ? <SourcesTab showArchived={showArchived} scope={scope} scopeCompanies={scopeCompanies} view={sourcesView} params={params} /> : null}
        {tab === "personas" ? <PersonasTab /> : null}
        {tab === "regulators" ? <RegulatorsTab params={params} /> : null}
      </div>
    </>
  );
}

const FILES_PAGE_SIZE = 25;

async function FilesTab({ params, attention, scope, scopeCompanies }: { params: Record<string, string | string[] | undefined>; attention: boolean; scope: string | undefined; scopeCompanies: ScopeCompany[] }) {
  const repository = getCiRepository();
  const companyIds = scopedCompanyIds(scope, scopeCompanies);
  const all = await safe("files", () => repository.listDatasetFilesPage({ companyIds, attentionOnly: attention, limit: FILES_PAGE_SIZE, offset: pageOffset(params.page, FILES_PAGE_SIZE) }));
  if (!all) return <Unavailable what="Files" />;
  const [keys, archived] = await Promise.all([
    safe("file_keys", () => repository.listDuplicateKeys()),
    safe("files_archived", () => repository.listDatasetFilesPage({ archived: true, companyIds, limit: FILES_PAGE_SIZE, offset: pageOffset(params.archivePage, FILES_PAGE_SIZE) })),
  ]);
  const duplicates = keys ? markDuplicates(keys) : new Map();
  const rows = all.items.map((row) => ({ ...row, duplicateOf: duplicates.get(row.id) ?? null }));
  return <>
    {all.total > all.items.length ? <p className="text-xs text-ink-muted">The type filter, labels and bulk selection apply to this page. Tick files to dismiss several at once; use Previous and Next under the list to inspect more matching files.</p> : null}
    <FilesWorkbench key={`${scope ?? "all"}:${params.page ?? "1"}:${attention}`} initialType={typeof params.fileType === "string" ? params.fileType : "All"} initialPreview={params.preview === "Source" || params.preview === "Markdown" || params.preview === "Metadata" ? params.preview : null} rows={rows} archivedRows={archived?.items ?? []} companies={scopeCompanies} attentionOnly={attention} emailCapture={isAdmin()} initialFile={typeof params.file === "string" ? params.file : null} rangeLabel={all.total > all.items.length ? `${all.items.length ? all.offset + 1 : 0}–${all.items.length ? all.offset + all.items.length : 0} of ${all.total}` : null} pagination={all.total > all.items.length ? <ResultPagination embedded page={all} href={paramsHref("/dataset", params)} label="Files" /> : null} archivePagination={archived && archived.total > archived.items.length ? <ResultPagination embedded page={archived} href={paramsHref("/dataset", params)} pageKey="archivePage" label="Archived files" /> : null} />
    {!archived ? <Unavailable what="Archived files" /> : null}
  </>;
}

async function CompaniesTab({ category, showArchived, scope, scopeCompanies }: { category: CiOrganisationCategory; showArchived: boolean; scope: string | undefined; scopeCompanies: ScopeCompany[] }) {
  const repository = getCiRepository();
  const [portfolio, counts, archivedCompanies, candidates, activeOperations] = await Promise.all([
    safe("companies", () => repository.listCompanyPortfolio({ category, includeArchived: showArchived })),
    safe("counts", () => repository.countActiveCompaniesByCategory()),
    safe("company_archive", () => repository.listArchived("company", { category })),
    category === "competitor" ? safe("candidates", () => getOnboardingService().listCandidates()) : Promise.resolve(null),
    safe("reviews", () => repository.listOperations({ active: true, limit: 200 })),
  ]);
  // Review sets waiting per company, so the list shows where a decision is needed.
  const waiting = new Map<string, number>();
  for (const operation of activeOperations ?? []) {
    if (operation.state === "awaiting_review" && operation.companyId) waiting.set(operation.companyId, (waiting.get(operation.companyId) ?? 0) + 1);
  }
  const suggested = (candidates ?? []).filter((candidate) => candidate.state === "suggested");
  if (!portfolio) return <Unavailable what="Companies" />;
  const companies = filterByScope(portfolio, (company) => company.id, scope, scopeCompanies);
  const activeCount = companies.filter((company) => company.status === "active").length;
  const scannedCompanyIds = companies.filter((company) => company.scanState !== "unscanned").map((company) => company.id);
  const base = { tab: "companies" as const, scope };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full bg-subtle p-1" role="group" aria-label="Organisation category">
          {([["competitor", "Competitors"], ["industry_governance", "Industry governance"]] as const).map(([id, label]) => (
            <Link prefetch={false}
              key={id}
              href={datasetHref({ ...base, category: id, showArchived })}
              aria-current={id === category ? "true" : undefined}
              className={`rounded-full px-3 py-1 text-sm ${id === category ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
            >
              {label}{counts ? ` · ${counts[id]}` : ""}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DatasetActions category={category} companies={companies} scannedCompanyIds={scannedCompanyIds} />
          <Link prefetch={false} href={datasetHref({ ...base, category, showArchived: !showArchived })} className={buttonClass("text")}>{showArchived ? "Hide archived" : "Show archived"}</Link>
        </div>
      </div>
      {suggested.length ? (
        <div role="region" aria-label="Suggested competitors" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand-tint/60 px-4 py-3 ring-1 ring-line">
          <p className="text-sm text-ink">
            <span className="font-medium">Suggested competitors:</span> {suggested.slice(0, 5).map((candidate) => candidate.name).join(", ")}{suggested.length > 5 ? ` and ${suggested.length - 5} more` : ""}
          </p>
          <Link prefetch={false} href="/onboarding?step=3" className={buttonClass("text")}>Review suggestions</Link>
        </div>
      ) : null}
      <Card title={`Tracked companies · ${activeCount}${category === "competitor" ? "/10" : ""} active`}>
        <p className="mb-3 text-sm text-ink-muted">
          {category === "competitor"
            ? "Track up to 10 active competitors. Archiving stops new capture without deleting evidence or history."
            : "Track industry bodies, authorities, standards setters and associations, and their official updates."}
        </p>
        {companies.length ? (
          <ul className="divide-y divide-line">
            {companies.map((company) => {
              const status = companyStatus(company);
              const highlights = importantCategories[category]
                .map((slug) => ({ slug, count: company.evidenceCategoryCounts[slug] ?? 0 }))
                .filter((item) => item.count > 0)
                .slice(0, 3);
              const lastUpdated = company.latestSuccessfulUpdateAt ? <LocalDateTime value={company.latestSuccessfulUpdateAt} /> : company.scanState === "unscanned" ? "Not scanned" : "No updates found";
              return (
                <li key={company.id} className="flex items-center gap-2 hover:bg-subtle">
                  <Link prefetch={false} href={`/competitive-intelligence/companies/${company.id}`} className="flex min-w-0 flex-1 items-center gap-4 py-3">
                    <CompanyLogo name={company.name} logoUrl={company.logoUrl} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{company.name}</p>
                      <p className="text-xs text-ink-muted">
                        {company.evidenceCount ? `${company.evidenceCount} evidence item${company.evidenceCount === 1 ? "" : "s"}` : "No evidence"} · Data last refreshed: {lastUpdated}
                      </p>
                      {company.status === "active" && company.scanState === "failed" ? <p className="mt-1 text-xs text-danger">{stalledWorkHint("scan").message}</p> : null}
                      {highlights.length ? <p className="mt-1 text-xs text-ink-muted">{highlights.map((item) => `${evidenceLabels[item.slug]} ${item.count}`).join(" · ")}</p> : null}
                    </div>
                    <Pill tone={status.tone}>{status.label}</Pill>
                  </Link>
                  {company.status === "active" && category === "competitor" ? (
                    <Link prefetch={false} href={`/context?tab=changes&scope=${encodeURIComponent(company.id)}`} title="What changed for this organisation, over a period you choose, in Context" className="whitespace-nowrap text-xs font-medium text-brand-ink hover:underline">View changes in Context</Link>
                  ) : null}
                  {company.status === "active" && waiting.get(company.id) ? (
                    <Link prefetch={false} href={`/competitive-intelligence/companies/${company.id}#profile-review`} title="Candidate sets waiting for your accept, edit or reject. Open the company to see the individual decisions." className="rounded-full bg-brand-tint px-3 py-1 text-xs font-medium text-brand-ink hover:underline">
                      {reviewCountLabel({ sets: waiting.get(company.id) ?? 0 })}
                    </Link>
                  ) : null}
                  {company.status === "active" && company.scanState === "failed" ? <Link prefetch={false} href="/settings?tab=keys" className="whitespace-nowrap text-xs font-medium text-brand-ink hover:underline">Connect an AI key</Link> : null}
                  {company.status === "active" && company.scanState === "failed" ? <CompanyProfileScanAction companyId={company.id} hasScans label="Retry scan" /> : null}
                  {company.status === "active" && category === "competitor" ? <SelfToggle companyId={company.id} isSelf={company.isSelf} /> : null}
                  {company.status === "active" && !company.isSelf ? <DismissButton entity="company" id={company.id} /> : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-6 text-center text-sm text-ink-muted">
            {showArchived || scope ? "No organisations in this view." : `No ${category === "competitor" ? "competitors" : "industry governance organisations"} yet. Use Add company to validate and save the first one.`}
          </p>
        )}
      </Card>
      <ArchiveSection entity="company" items={archivedCompanies ?? []} title={category === "competitor" ? "Archived competitors" : "Archived organisations"} />
    </>
  );
}

function SourcesViewToggle({ view, showArchived, scope }: { view: "list" | "coverage"; showArchived: boolean; scope: string | undefined }) {
  return (
    <div className="inline-flex rounded-full bg-subtle p-1" role="group" aria-label="Sources view">
      {([["list", "Source register"], ["coverage", "Coverage"]] as const).map(([id, label]) => (
        <Link prefetch={false}
          key={id}
          href={datasetHref({ tab: "sources", showArchived, scope, view: id })}
          aria-current={id === view ? "true" : undefined}
          className={`rounded-full px-3 py-1 text-sm ${id === view ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}

async function CoverageView({ showArchived, scope, scopeCompanies }: { showArchived: boolean; scope: string | undefined; scopeCompanies: ScopeCompany[] }) {
  const coverage = await safe("coverage", () => getOnboardingService().coverage());
  const gapCheck = coverage ? await safe("gap check", () => loadGapCheck(coverage)) : null;
  const scopedGaps = gapCheck ? { ...gapCheck, companies: filterByScope(gapCheck.companies, (row) => row.companyId, scope, scopeCompanies) } : null;
  const gapSplit = scopedGaps ? splitGapsForGrid(scopedGaps, CI_CHECKLIST_SOURCE_CLASSES) : null;
  const discovery = await safe("discovery coverage", () => loadDiscoveryCoverage());
  const discoveryRows = discovery ? filterByScope(discovery.rows, (row) => row.companyId, scope, scopeCompanies) : null;
  const discoveryCards = discovery ? await safe("discovery cards", () => loadDiscoveryCards()) : null;
  const waitingCards = discoveryCards ? filterByScope(discoveryCards.filter((card) => isWaiting(card.state)), (card) => card.companyId, scope, scopeCompanies) : [];
  return (
    <GapResearchProvider>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SourcesViewToggle view="coverage" showArchived={showArchived} scope={scope} />
        <Link prefetch={false} href="/onboarding?step=4" className={buttonClass("text")}>Open setup</Link>
      </div>
      <Card title="Coverage by source class">
        <p className="mb-3 text-sm text-ink-muted">What each company&apos;s scan found per source class, and the decision in force. Open a company to change its decisions; gaps here become the dossier&apos;s open gaps.</p>
        {coverage ? <CoverageGrid coverage={filterByScope(coverage, (row) => row.companyId, scope, scopeCompanies)} gaps={gapSplit?.inGrid} /> : <Unavailable what="Coverage" />}
      </Card>
      <section aria-labelledby="gap-check-heading" className="grid gap-3">
        <h2 id="gap-check-heading" className="text-base font-medium text-ink">{scopedGaps?.ownName ? `Other gaps compared with ${scopedGaps.ownName}` : "Gaps compared with your company"}</h2>
        {gapSplit ? <GapCheckPanel shared check={gapSplit.rest} shownInGrid={gapSplit.inGrid.size} /> : <Unavailable what="The gap check" />}
      </section>
      <Card title="Content discovery">
        <p className="mb-3 text-sm text-ink-muted">Release notes and downloadable content per company: found by search, confirmed by you, and checked again on a schedule. Leave a lane out when a company does not publish it, and reopen it any time.</p>
        {discoveryRows ? <DiscoveryCoverage heading="Coverage" rows={discoveryRows} {...coverageSummary(discoveryRows)} inlineDecisions={Boolean(discoveryCards)} /> : <p className="text-sm text-ink-muted">Content discovery needs a database update before it can show here.</p>}
        {waitingCards.length ? (
          <div id="discovery-decisions" className="mt-4 grid gap-3 scroll-mt-24">
            <h3 className="text-sm font-medium text-ink">Waiting for your decision · {waitingCards.length}</h3>
            <ul className="grid gap-3">{waitingCards.map((card) => <DiscoveryWorkstreamCard key={card.id} item={card} />)}</ul>
          </div>
        ) : discoveryRows ? <p className="mt-3 text-sm text-ink-muted">Nothing is waiting for your decision.</p> : null}
        <p className="mt-3 text-sm"><Link prefetch={false} href="/competitive-intelligence/discovery" className="text-brand-ink underline">Open content discovery</Link> for searches across all companies and the lanes already decided.</p>
      </Card>
    </GapResearchProvider>
  );
}

async function SourcesTab({ showArchived, scope, scopeCompanies, view, params }: { showArchived: boolean; scope: string | undefined; scopeCompanies: ScopeCompany[]; view: "list" | "coverage"; params: Record<string, string | string[] | undefined> }) {
  if (view === "coverage") return <CoverageView showArchived={showArchived} scope={scope} scopeCompanies={scopeCompanies} />;
  const all = await safe("sources", () => getDossierRepository().loadRegister({ includeArchived: showArchived }));
  if (!all) return <Unavailable what="Sources" />;
  const scoped = filterByScope(all, (row) => row.companyId, scope, scopeCompanies);
  const value = (key: string) => typeof params[key] === "string" ? params[key] : "";
  const rows = scoped.filter((row) => (
    (!value("kind") || row.kind === value("kind")) &&
    (!value("company") || row.companyId === value("company")) &&
    (!value("sourceClass") || row.sourceClass === value("sourceClass")) &&
    (!value("state") || row.monitoringState === value("state")) &&
    `${row.label} ${row.url} ${row.companyName ?? ""}`.toLowerCase().includes(value("q").toLowerCase())
  ));
  const configured = rows.filter((row) => row.kind === "source").length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SourcesViewToggle view="list" showArchived={showArchived} scope={scope} />
        <p className="text-sm text-ink-muted">Archived-company sources are suspended and hidden by default.</p>
        <Link prefetch={false} href={datasetHref({ tab: "sources", showArchived: !showArchived, scope })} className={buttonClass("outlined")}>{showArchived ? "Hide archived" : "Show archived"}</Link>
      </div>
      <ScanFrequencyCard items={(await safe("scan_recommendations", () => loadScanRecommendations())) ?? []} />
      <Card title="Source register">
        <CaptureToolControl />
        <form action="/dataset" className="mb-4 flex flex-wrap items-end gap-3 text-sm">
          <input type="hidden" name="tab" value="sources" />
          {scope ? <input type="hidden" name="scope" value={scope} /> : null}
          {showArchived ? <input type="hidden" name="showArchived" value="1" /> : null}
          {value("market") === "0" ? <input type="hidden" name="market" value="0" /> : null}
          <label className="grid gap-1">Find source<input name="q" defaultValue={value("q")} className="max-w-full rounded border border-line bg-surface p-2" /></label>
          <label className="grid gap-1">Kind<select name="kind" defaultValue={value("kind")} className="rounded border border-line bg-surface p-2"><option value="">All</option><option value="source">Configured</option><option value="candidate">Discovered</option></select></label>
          <label className="grid gap-1">Organisation<select name="company" defaultValue={value("company")} className="max-w-full rounded border border-line bg-surface p-2"><option value="">All in scope</option>{scopeCompanies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select></label>
          <label className="grid gap-1">Source class<select name="sourceClass" defaultValue={value("sourceClass")} className="rounded border border-line bg-surface p-2"><option value="">All classes</option>{CI_SOURCE_CLASSES.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></label>
          <label className="grid gap-1">State<select name="state" defaultValue={value("state")} className="rounded border border-line bg-surface p-2"><option value="">All states</option>{Object.entries(REGISTER_STATE_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <button type="submit" className={buttonClass("outlined")}>Apply source filters</button>
          <Link prefetch={false} href={datasetHref({ tab: "sources", scope, showArchived })} className="text-brand-ink underline">Clear source filters</Link>
        </form>
        <p className="mb-3 text-sm text-ink-muted">{configured} configured source{configured === 1 ? "" : "s"} and {rows.filter((row) => row.kind === "candidate" && row.ownership === "official").length} on organisations&apos; own domains, plus {rows.filter((row) => row.ownership === "third_party").length} third-party. Each has a grade, monitoring state, last check, evidence count and a note on why it matters. Public HTML and plain text are supported; authenticated, binary, social API and oversized sources are recorded as explicit review states.</p>
        <SourceRegisterTable
          rows={rows}
          showCompany
          empty="No sources match these filters. Clear filters or add a source from a company profile."
          action={(row) => {
            const action = sourceRowAction(row);
            if (action === "none") return null;
            if (action === "read_only") return <Pill>Read-only</Pill>;
            // Capture is refused until someone confirms the organisation, so offer that instead.
            if (action === "held") return (
              <div className="flex max-w-56 flex-col items-start gap-1">
                <Pill tone="warning">Held: may be another organisation</Pill>
                <span className="text-xs text-ink-muted">Capture is paused until you confirm this page belongs to {row.companyName ?? "this organisation"}.</span>
                <ApiActionButton className={buttonClass("outlined")} endpoint={`/api/v1/competitive-intelligence/sources/${row.id}/register`} method="PATCH" body={{ monitoringState: "monitor", registerNote: IDENTITY_CONFIRMED_NOTE }} pendingLabel="Saving…" success="Source confirmed; Capture is available again.">This is the right organisation</ApiActionButton>
              </div>
            );
            return <><CaptureSourceButton sourceId={row.id} className={buttonClass("outlined")} /><BackfillButton sourceId={row.id} /></>;
          }}
        />
      </Card>
      <p className="text-xs text-ink-muted">Capture runs when you trigger it. The one exception is regulators with a Background scan set in <Link prefetch={false} href={datasetHref({ tab: "regulators", scope })} className="text-brand-ink hover:underline">Dataset → Regulators</Link>: a daily job (05:00 UTC) checks those that are due. Nothing else is checked on its own.</p>
    </>
  );
}

async function PersonasTab() {
  const personas = await safe("personas", () => getPersonaRepository().list());
  if (!personas) return <Unavailable what="Personas" />;
  const knowledge = personas.reduce((total, persona) => total + sharedKnowledge(persona).knowledge.length, 0);
  const pending = personas.reduce((total, persona) => total + sharedKnowledge(persona).pendingUpdates, 0);
  const validation = personas.reduce((total, persona) => total + sharedKnowledge(persona).unresolvedKnowledge, 0);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Active personas" value={String(personas.length)} hint="Archived profiles are retained in Manage & create" />
        <StatTile label="Source-backed insights" value={String(knowledge)} hint="Usable knowledge, uncertain claims excluded" />
        <Link prefetch={false} href="/personas?queue=decisions"><StatTile label="Pending decisions" value={String(pending)} hint="Open personas with proposals to accept or reject" /></Link>
        <Link prefetch={false} href="/personas?queue=validation"><StatTile label="Claims needing validation" value={String(validation)} hint="Open claims excluded from shared knowledge" /></Link>
      </div>
      <Card
        title="Persona library"
        actions={<div className="flex flex-wrap gap-2"><ButtonLink href="/personas" variant="text">Manage & create</ButtonLink><ButtonLink href="/personas/sources" variant="text">Source library</ButtonLink><ButtonLink href="/customer-journey" variant="text">Customer Journey</ButtonLink><ButtonLink href="/competitive-intelligence/personas" variant="text">Persona lens</ButtonLink></div>}
      >
        <p className="mb-3 text-sm text-ink-muted">Read shared persona knowledge here. In Context, the lens reweights Thinking points; in Exploration → Statements, it sorts term matches. It does not filter accepted Signals by a persona relation.</p>
        {personas.length ? (
          <ul className="divide-y divide-line">
            {personas.map((persona) => {
              const shared = sharedKnowledge(persona);
              return (
                <li key={persona.id}>
                  <div className="flex flex-wrap items-center gap-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-ink-muted">{persona.roleGroup}</p>
                      <Link prefetch={false} href={`/personas/${persona.id}`} className="block truncate text-sm font-medium text-brand-ink hover:underline">{persona.title}</Link>
                      <p className="line-clamp-2 text-xs text-ink-muted">{persona.summary}</p>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs text-brand-ink"><span className="text-ink-muted">{shared.knowledge.length} insights</span><Link prefetch={false} href={`/personas/${persona.id}?queue=decisions#persona-decisions`} className="underline">{pendingDecisionLabel(shared.pendingUpdates)}</Link><Link prefetch={false} href={`/personas/${persona.id}?queue=validation#persona-knowledge`} className="underline">{validationClaimLabel(shared.unresolvedKnowledge)}</Link></div>
                    <Pill tone={persona.hypothesis ? "warning" : "info"}>{persona.hypothesis ? "Hypothesis" : "Baseline"}</Pill>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <p className="py-6 text-center text-sm text-ink-muted">No personas yet. Create the first one from Manage & create.</p>}
      </Card>
    </>
  );
}
