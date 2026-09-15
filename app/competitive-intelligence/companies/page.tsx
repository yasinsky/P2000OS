import type { Metadata } from "next";
import Link from "next/link";
import { PortfolioActions } from "../../../components/competitive-intelligence-actions";
import { CompanyLogo } from "../../../components/company-logo";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { Badge, PageHeader, Section } from "../../../components/ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import type {
  CiCompanyPortfolioSummary,
  CiOrganisationCategory,
  CiTaxonomySlug,
} from "../../../lib/competitive-intelligence/types";
import { CI_PROFILE_SCAN_QUOTA_SCOPE } from "../../../lib/ai-routing/quota-advisor";
import { getServerAiQuotaAdvisor } from "../../../lib/ai-routing/service";

export const metadata: Metadata = { title: "Companies · Market Signals" };
export const revalidate = 30;

const importantCategories: Record<CiOrganisationCategory, CiTaxonomySlug[]> = {
  competitor: ["product", "pricing", "partnership"],
  industry_governance: [
    "publication",
    "standards-guidance",
    "consultation",
    "regulatory-announcement",
    "affiliation",
    "related-entity",
    "event-deadline",
  ],
};

const categoryLabels: Record<CiOrganisationCategory, string> = {
  competitor: "Competitor",
  industry_governance: "Industry governance",
};

const evidenceLabels: Partial<Record<CiTaxonomySlug, string>> = {
  product: "Product",
  pricing: "Pricing",
  partnership: "Partnerships",
  publication: "Publications",
  "standards-guidance": "Standards & guidance",
  consultation: "Consultations",
  "regulatory-announcement": "Regulatory updates",
  affiliation: "Affiliations",
  "related-entity": "Related bodies",
  "event-deadline": "Events & deadlines",
};

function displayStatus(company: CiCompanyPortfolioSummary) {
  if (company.status === "archived") return { label: "Archived", tone: "neutral" as const };
  if (company.scanState === "scanning") return { label: "Scanning", tone: "neutral" as const };
  if (company.scanState === "failed") return { label: "Failed", tone: "danger" as const };
  if (company.scanState === "unscanned") return { label: "Unscanned", tone: "warning" as const };
  return { label: "Active", tone: "positive" as const };
}

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<{ showArchived?: string; category?: string }>;
}) {
  const query = await searchParams;
  const showArchived = query.showArchived === "1";
  const category: CiOrganisationCategory = query.category === "industry_governance"
    ? "industry_governance"
    : "competitor";
  const repository = getCiRepository();
  const [companies, counts, scanCostAdvice] = await Promise.all([
    repository.listCompanyPortfolio({ category, includeArchived: showArchived }),
    repository.countActiveCompaniesByCategory(),
    (async () => {
      try {
        return await getServerAiQuotaAdvisor().getActionCostAdvice({
            scopeType: "framework",
            scopeId: CI_PROFILE_SCAN_QUOTA_SCOPE,
            moduleId: "competitor-intelligence",
            taskKind: "extraction",
            ceilingUsd: 0.2,
          });
      } catch (error) {
        console.warn({
          component: "ai_quota_advisor",
          event: "page_widget_unavailable",
          page: "app/competitive-intelligence/companies/page.tsx",
          message: error instanceof Error ? error.message : "Unknown quota advisor error",
        });
        return null;
      }
    })(),
  ]);
  const activeCount = companies.filter((company) => company.status === "active").length;
  const scannedCompanyIds = companies
    .filter((company) => company.scanState !== "unscanned")
    .map((company) => company.id);
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Market Signals · Portfolio"
        title="Companies under watch"
        description={category === "competitor"
          ? "Monitor up to 10 active competitors. Archiving stops monitoring without deleting evidence or history."
          : "Monitor industry bodies, authorities, standards setters, associations, and their official updates."}
      />

      <nav className="ci-portfolio-tabs" aria-label="Organisation category">
        <Link className={category === "competitor" ? "active" : ""} href={`/competitive-intelligence/companies${showArchived ? "?showArchived=1" : ""}`}>
          <span>Competitors</span><strong>{counts.competitor}</strong>
        </Link>
        <Link className={category === "industry_governance" ? "active" : ""} href={`/competitive-intelligence/companies?category=industry_governance${showArchived ? "&showArchived=1" : ""}`}>
          <span>Industry governance</span><strong>{counts.industry_governance}</strong>
        </Link>
      </nav>

      <PortfolioActions
        category={category}
        companies={companies}
        scannedCompanyIds={scannedCompanyIds}
        showArchived={showArchived}
        scanCostAdvice={scanCostAdvice}
      />

      <Section title={`Portfolio · ${activeCount}${category === "competitor" ? "/10" : ""} active`}>
        <div className="ci-company-list ci-company-list--rich">
          {companies.length ? companies.map((company) => {
            const status = displayStatus(company);
            const countsToShow = importantCategories[category]
              .map((slug) => ({ slug, count: company.evidenceCategoryCounts[slug] ?? 0 }))
              .filter((item) => item.count > 0)
              .slice(0, 3);
            const lastUpdated = company.latestSuccessfulUpdateAt
              ? formatCiDate(company.latestSuccessfulUpdateAt)
              : company.scanState === "unscanned"
                ? "Not scanned"
                : "No updates found";
            return (
              <Link href={`/competitive-intelligence/companies/${company.id}`} key={company.id}>
                <CompanyLogo name={company.name} logoUrl={company.logoUrl} />
                <div className="ci-company-summary">
                  <div className="ci-company-title"><strong>{company.name}</strong><span>{categoryLabels[company.category]}</span></div>
                  <p>
                    {company.evidenceCount ? `${company.evidenceCount} evidence item${company.evidenceCount === 1 ? "" : "s"}` : "No evidence"}
                    {" · "}Last updated: {lastUpdated}
                  </p>
                  {countsToShow.length ? <div className="ci-company-category-counts">{countsToShow.map((item) => <span key={item.slug}>{evidenceLabels[item.slug]} {item.count}</span>)}</div> : null}
                </div>
                <Badge tone={status.tone}>{status.label}</Badge>
                <span aria-hidden="true">→</span>
              </Link>
            );
          }) : (
            <div className="empty-state ci-empty-wide">
              <strong>{showArchived ? "No organisations in this view" : `No ${category === "competitor" ? "competitors" : "industry governance organisations"} yet`}</strong>
              <p>Use Add company in Actions to validate and save the first organisation.</p>
            </div>
          )}
        </div>
      </Section>
    </div>
  );
}
