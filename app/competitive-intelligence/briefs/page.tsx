import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, Section } from "../../../components/ui";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Briefs · Competitive Intelligence" };
export const dynamic = "force-dynamic";

export default async function BriefsPage({
  searchParams,
}: {
  searchParams: Promise<{ showArchived?: string }>;
}) {
  const showArchived = (await searchParams).showArchived === "1";
  const repository = getCiRepository();
  const [briefs, companies] = await Promise.all([
    repository.listBriefs(undefined, { includeArchived: showArchived }),
    repository.listCompanies({ includeArchived: true }),
  ]);
  const status = new Map(companies.map((company) => [company.id, company.status]));
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Competitive Intelligence · Briefs"
        title="Reusable intelligence with its sources attached"
        description="Briefs preserve the exact evidence and insight versions used, so they can be regenerated without rewriting history."
      />
      <div className="ci-scope-toggle">
        <span>Briefs for active companies are shown by default.</span>
        <Link className="button secondary" href={showArchived ? "/competitive-intelligence/briefs" : "/competitive-intelligence/briefs?showArchived=1"}>
          {showArchived ? "Hide archived" : "Show archived"}
        </Link>
      </div>
      <Section title="Competitive briefs" description={`${briefs.length} saved version${briefs.length === 1 ? "" : "s"}`}>
        <div className="ci-brief-grid">
          {briefs.length ? briefs.map((brief) => (
            <Link href={`/competitive-intelligence/briefs/${brief.id}`} key={brief.id}>
              <div className="ci-record-topline"><span>{brief.companyName}{status.get(brief.companyId) === "archived" ? " · archived/read-only" : ""}</span><span>v{brief.version}</span></div>
              <h3>{brief.title}</h3>
              <p>{brief.evidenceCount} evidence source{brief.evidenceCount === 1 ? "" : "s"} · {formatCiDate(brief.generatedAt)}</p>
              <span className="ci-open-link">Open brief →</span>
            </Link>
          )) : <div className="empty-state ci-empty-wide"><strong>No briefs generated</strong><p>Open a company profile and generate an evidence-backed brief.</p></div>}
        </div>
      </Section>
    </div>
  );
}
