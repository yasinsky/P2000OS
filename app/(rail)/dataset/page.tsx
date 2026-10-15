import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ApiActionButton } from "../../../components/competitive-intelligence-actions";
import { CompanyLogo } from "../../../components/company-logo";
import { SourceStatus, formatCiDate } from "../../../components/competitive-intelligence-ui";
import { EmailTriageList } from "../../../components/email-intake-triage";
import { DatasetActions } from "../../../components/rail/dataset-actions";
import { FilesWorkbench } from "../../../components/rail/files-workbench";
import { SelfToggle } from "../../../components/rail/self-toggle";
import { ButtonLink, Card, PageHeader, Pill, StatTile, TabLinks, Unavailable, buttonClass, type PillTone } from "../../../components/rail/primitives";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import type { CiCompanyPortfolioSummary, CiOrganisationCategory, CiTaxonomySlug } from "../../../lib/competitive-intelligence/types";
import { DATASET_TABS, datasetHref, filterByScope, type DatasetTab } from "../../../lib/dataset-view";
import { resolveView } from "../../../lib/dashboard-format";
import { getSupabaseEmailIntakeRepository } from "../../../lib/email-intake/supabase-repository";
import { buildTriageQueue } from "../../../lib/email-intake/triage-queue";
import { getPersonaRepository } from "../../../lib/personas/server";
import { sharedKnowledge } from "../../../lib/personas/knowledge";
import { logFailure } from "../../../lib/monitoring";
import type { ScopeCompany } from "../../../lib/scope";

export const metadata: Metadata = { title: "Dataset" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const tabLabels: Record<DatasetTab, string> = { files: "Files", companies: "Companies", sources: "Sources", email: "Email", personas: "Personas" };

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
  const scopeCompanies: ScopeCompany[] = (await safe("scope", () => repository.listCompanies()))?.map((company) => ({ id: company.id, name: company.name, self: company.isSelf })) ?? [];
  const files = await safe("files_attention", () => repository.listDatasetFiles());
  const issueCounts = await safe("issues", () => repository.getIssueCounts());
  const fileAttention = files?.filter((file) => file.needsAttention).length ?? 0;
  const openIssues = issueCounts ? issueCounts.source + issueCounts.scan + issueCounts.analysis + issueCounts.review : 0;
  const base = { category, showArchived, attention: false, scope };
  return (
    <>
      <PageHeader
        title="Dataset"
        description="Companies, sources, incoming email and buyer personas in one place."
        actions={fileAttention ? (
          <Link href={datasetHref({ tab: "files", attention: true, scope })} className="inline-flex items-center gap-2 rounded-full bg-warning-tint px-3 py-1.5 text-sm font-medium text-warning">
            {fileAttention} file{fileAttention === 1 ? "" : "s"} need{fileAttention === 1 ? "s" : ""} attention
          </Link>
        ) : openIssues ? (
          <Link href="/competitive-intelligence/issues" className="inline-flex items-center gap-2 rounded-full bg-subtle px-3 py-1.5 text-sm text-ink-muted hover:text-ink">
            {openIssues} open issue{openIssues === 1 ? "" : "s"} · Issue Center
          </Link>
        ) : undefined}
      />
      <TabLinks label="Dataset sections" tabs={DATASET_TABS.map((id) => ({ href: datasetHref({ ...base, tab: id }), label: tabLabels[id], active: id === tab }))} />
      <div className="mt-6 space-y-6">
        {tab === "files" ? <FilesTab attention={params.attention === "1"} scope={scope} scopeCompanies={scopeCompanies} /> : null}
        {tab === "companies" ? <CompaniesTab category={category} showArchived={showArchived} scope={scope} scopeCompanies={scopeCompanies} /> : null}
        {tab === "sources" ? <SourcesTab showArchived={showArchived} scope={scope} scopeCompanies={scopeCompanies} /> : null}
        {tab === "email" ? <EmailTab /> : null}
        {tab === "personas" ? <PersonasTab /> : null}
      </div>
    </>
  );
}

async function FilesTab({ attention, scope, scopeCompanies }: { attention: boolean; scope: string | undefined; scopeCompanies: ScopeCompany[] }) {
  const all = await safe("files", () => getCiRepository().listDatasetFiles());
  if (!all) return <Unavailable what="Files" />;
  const rows = filterByScope(all, (row) => row.companyId, scope, scopeCompanies);
  return <FilesWorkbench rows={rows} companies={scopeCompanies} attentionOnly={attention} />;
}

async function CompaniesTab({ category, showArchived, scope, scopeCompanies }: { category: CiOrganisationCategory; showArchived: boolean; scope: string | undefined; scopeCompanies: ScopeCompany[] }) {
  const repository = getCiRepository();
  const [portfolio, counts] = await Promise.all([
    safe("companies", () => repository.listCompanyPortfolio({ category, includeArchived: showArchived })),
    safe("counts", () => repository.countActiveCompaniesByCategory()),
  ]);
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
            <Link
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
          <Link href={datasetHref({ ...base, category, showArchived: !showArchived })} className={buttonClass("text")}>{showArchived ? "Hide archived" : "Show archived"}</Link>
        </div>
      </div>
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
              const lastUpdated = company.latestSuccessfulUpdateAt ? formatCiDate(company.latestSuccessfulUpdateAt) : company.scanState === "unscanned" ? "Not scanned" : "No updates found";
              return (
                <li key={company.id} className="flex items-center gap-2 hover:bg-subtle">
                  <Link href={`/competitive-intelligence/companies/${company.id}`} className="flex min-w-0 flex-1 items-center gap-4 py-3">
                    <CompanyLogo name={company.name} logoUrl={company.logoUrl} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{company.name}</p>
                      <p className="text-xs text-ink-muted">
                        {company.evidenceCount ? `${company.evidenceCount} evidence item${company.evidenceCount === 1 ? "" : "s"}` : "No evidence"} · Last updated: {lastUpdated}
                      </p>
                      {highlights.length ? <p className="mt-1 text-xs text-ink-muted">{highlights.map((item) => `${evidenceLabels[item.slug]} ${item.count}`).join(" · ")}</p> : null}
                    </div>
                    <Pill tone={status.tone}>{status.label}</Pill>
                  </Link>
                  {company.status === "active" && category === "competitor" ? <SelfToggle companyId={company.id} isSelf={company.isSelf} /> : null}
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
    </>
  );
}

async function SourcesTab({ showArchived, scope, scopeCompanies }: { showArchived: boolean; scope: string | undefined; scopeCompanies: ScopeCompany[] }) {
  const all = await safe("sources", () => getCiRepository().listSources(undefined, { includeArchived: showArchived }));
  if (!all) return <Unavailable what="Sources" />;
  const sources = filterByScope(all, (source) => source.companyId, scope, scopeCompanies);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted">Archived-company sources are suspended and hidden by default.</p>
        <Link href={datasetHref({ tab: "sources", showArchived: !showArchived, scope })} className={buttonClass("outlined")}>{showArchived ? "Hide archived" : "Show archived"}</Link>
      </div>
      <Card title="Configured sources">
        <p className="mb-3 text-sm text-ink-muted">{sources.length} public source{sources.length === 1 ? "" : "s"}. Public HTML and plain text are supported; authenticated, binary, social API and oversized sources are recorded as explicit review states.</p>
        {sources.length ? (
          <ul className="divide-y divide-line">
            {sources.map((source) => (
              <li key={source.id} className="grid items-center gap-3 py-3 md:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">{source.label}</p>
                  <Link href={`/competitive-intelligence/companies/${source.companyId}`} className="text-xs text-brand-ink hover:underline">{source.companyName}</Link>
                  <a href={source.canonicalUrl} target="_blank" rel="noreferrer" className="block truncate text-xs text-ink-muted hover:underline">{source.canonicalUrl}</a>
                </div>
                <div className="text-sm">{source.companyStatus === "archived" ? <Pill>Archived · suspended</Pill> : <SourceStatus source={source} />}</div>
                <div className="text-xs text-ink-muted">Checked {formatCiDate(source.lastCheckedAt)}<br />Next due {formatCiDate(source.nextDueAt)}</div>
                {source.companyStatus === "archived"
                  ? <Pill>Read-only</Pill>
                  : <ApiActionButton className={buttonClass("outlined")} endpoint={`/api/v1/competitive-intelligence/sources/${source.id}/scan`} pendingLabel="Capturing…" success="Source check completed.">Capture</ApiActionButton>}
              </li>
            ))}
          </ul>
        ) : <p className="py-6 text-center text-sm text-ink-muted">No sources configured. Add sources from a company profile.</p>}
      </Card>
      <p className="text-xs text-ink-muted">Capture runs only when triggered. No scheduler is configured, so nothing is checked continuously.</p>
    </>
  );
}

async function EmailTab() {
  const repository = await safe("email_repository", () => getSupabaseEmailIntakeRepository());
  if (!repository) return <Unavailable what="Email Intake" />;
  if (!repository.authenticated) redirect("/email-intake/sign-in");
  const dashboard = await safe("email_dashboard", () => repository.getDashboard());
  if (!dashboard) return <Unavailable what="Email Intake" />;
  const queue = await safe("email_queue", () => buildTriageQueue(repository, dashboard.latest));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Preserved emails" value={String(dashboard.total)} hint={`${dashboard.processed} ready to use`} />
        <StatTile label="Needs attention" value={String(dashboard.needsReview)} hint="Parsing still needs owner review" />
        <StatTile label="User notes" value={String(dashboard.withNotes)} hint="Stored separately from source text" />
        <StatTile label="Exact duplicates" value={String(dashboard.duplicates)} hint="Linked, never deleted" />
      </div>
      <Card
        title="Inbox"
        actions={<div className="flex gap-2"><ButtonLink href="/email-intake/review" variant="text">Issues</ButtonLink><ButtonLink href="/exploration?tab=email" variant="text">Explore evidence</ButtonLink><ButtonLink href="/email-intake/settings" variant="text">Capture address</ButtonLink></div>}
      >
        <p className="mb-3 text-sm text-ink-muted">Raw source is authoritative: the complete message is preserved before parsing, and corrections never overwrite it. Ranked by what needs you first.</p>
        {queue ? <EmailTriageList rows={queue.rows} emptyTitle="No captured emails yet" emptyCopy="Forward an email to your capture address to preserve and parse the first one." /> : <Unavailable what="The inbox" />}
      </Card>
    </>
  );
}

async function PersonasTab() {
  const personas = await safe("personas", () => getPersonaRepository().list());
  if (!personas) return <Unavailable what="Personas" />;
  const knowledge = personas.reduce((total, persona) => total + sharedKnowledge(persona).knowledge.length, 0);
  const pending = personas.reduce((total, persona) => total + persona.proposals.filter((update) => update.status === "pending").length, 0);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Buyer personas" value={String(personas.length)} hint="Shared across the Persona lens and Customer Journey" />
        <StatTile label="Source-backed insights" value={String(knowledge)} hint="Usable knowledge, uncertain claims excluded" />
        <StatTile label="Proposed updates" value={String(pending)} hint="Waiting for owner review" />
      </div>
      <Card
        title="Persona library"
        actions={<div className="flex flex-wrap gap-2"><ButtonLink href="/personas" variant="text">Manage & create</ButtonLink><ButtonLink href="/personas/sources" variant="text">Source library</ButtonLink><ButtonLink href="/customer-journey" variant="text">Customer Journey</ButtonLink><ButtonLink href="/competitive-intelligence/personas" variant="text">Persona lens</ButtonLink></div>}
      >
        <p className="mb-3 text-sm text-ink-muted">Personas are a lens on the market: open one to read its evidence-backed knowledge, or apply the lens to signals in Context.</p>
        {personas.length ? (
          <ul className="divide-y divide-line">
            {personas.map((persona) => {
              const shared = sharedKnowledge(persona);
              const review = persona.blocks.length - shared.knowledge.length + shared.pendingUpdates;
              return (
                <li key={persona.id}>
                  <Link href={`/personas/${persona.id}`} className="flex items-center gap-4 py-3 hover:bg-subtle">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-ink-muted">{persona.roleGroup}</p>
                      <p className="truncate text-sm font-medium text-ink">{persona.title}</p>
                      <p className="line-clamp-2 text-xs text-ink-muted">{persona.summary}</p>
                    </div>
                    <span className="hidden text-xs text-ink-muted sm:block">{shared.knowledge.length} insights · {review} to review</span>
                    <Pill tone={persona.hypothesis ? "warning" : "info"}>{persona.hypothesis ? "Hypothesis" : "Baseline"}</Pill>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : <p className="py-6 text-center text-sm text-ink-muted">No personas yet. Create the first one from Manage & create.</p>}
      </Card>
    </>
  );
}
