import type { Metadata } from "next";
import Link from "next/link";
import { CreateCompanyForm } from "../../../components/competitive-intelligence-actions";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { Badge, PageHeader, Section } from "../../../components/ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Companies · Competitive Intelligence" };
export const dynamic = "force-dynamic";

export default async function CompaniesPage() {
  const repository = getCiRepository();
  const [companies, sources] = await Promise.all([
    repository.listCompanies({ includeArchived: true }),
    repository.listSources(),
  ]);
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Competitive Intelligence · Portfolio"
        title="Companies under watch"
        description="Configure up to 10 active competitors. Archiving stops monitoring without deleting their evidence or history."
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
                    <p>{companySources.length} source{companySources.length === 1 ? "" : "s"} · updated {formatCiDate(company.updatedAt)}</p>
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

