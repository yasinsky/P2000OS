import type { Metadata } from "next";
import Link from "next/link";
import {
  CreateCompanyForm,
  ScanUnscannedCompanies,
} from "../../../components/competitive-intelligence-actions";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { Badge, PageHeader, Section } from "../../../components/ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Companies · Competitive Intelligence" };
export const dynamic = "force-dynamic";

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<{ showArchived?: string }>;
}) {
  const showArchived = (await searchParams).showArchived === "1";
  const repository = getCiRepository();
  const [companies, sources] = await Promise.all([
    repository.listCompanies({ includeArchived: showArchived }),
    repository.listSources(undefined, { includeArchived: showArchived }),
  ]);
  const companyScans = await Promise.all(
    companies.map((company) => repository.listCompanyProfileScans(company.id)),
  );
  const scannedCompanyIds = companies
    .filter((_, index) => companyScans[index].length > 0)
    .map((company) => company.id);
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Competitive Intelligence · Portfolio"
        title="Companies under watch"
        description="Configure up to 10 active competitors. Archiving stops monitoring without deleting their evidence or history."
      />
      <div className="ci-scope-toggle">
        <span>Active scope is the default.</span>
        <Link className="button secondary" href={showArchived ? "/competitive-intelligence/companies" : "/competitive-intelligence/companies?showArchived=1"}>
          {showArchived ? "Hide archived" : "Show archived"}
        </Link>
      </div>
      <ScanUnscannedCompanies
        companies={companies}
        scannedCompanyIds={scannedCompanyIds}
      />
      <div className="ci-two-column">
        <Section title={`Portfolio · ${companies.filter((company) => company.status === "active").length}/10 active`}>
          <div className="ci-company-list">
            {companies.length ? companies.map((company) => {
              const companySources = sources.filter((source) => source.companyId === company.id);
              return (
                <Link href={`/competitive-intelligence/companies/${company.id}`} key={company.id}>
                  <span className="ci-company-mark">{company.name.slice(0, 2).toUpperCase()}</span>
                  <div>
                    <strong>{company.name}</strong>
                    <p>
                      {companySources.length} source{companySources.length === 1 ? "" : "s"}
                      {" · "}
                      {companyScans[companies.indexOf(company)].length
                        ? `${companyScans[companies.indexOf(company)].length} profile scan${companyScans[companies.indexOf(company)].length === 1 ? "" : "s"}`
                        : "not scanned"}
                      {" · "}updated {formatCiDate(company.updatedAt)}
                    </p>
                  </div>
                  <Badge tone={company.status === "active" ? "positive" : "neutral"}>{company.status}</Badge>
                  <span aria-hidden="true">→</span>
                </Link>
              );
            }) : <div className="empty-state"><strong>No companies configured</strong><p>Add the first competitor to begin building its evidence history.</p></div>}
          </div>
        </Section>
        <Section title="Add a company" description="This becomes the foundation for monitoring and analysis.">
          <CreateCompanyForm />
        </Section>
      </div>
    </div>
  );
}
