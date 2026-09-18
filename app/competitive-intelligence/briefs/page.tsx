import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, Section } from "../../../components/ui";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { isBriefNotReady } from "../../../lib/competitive-intelligence/stakeholder-brief";

export const metadata: Metadata = { title: "Briefs · Market Signals" };
export const revalidate = 30;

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
  const readyBriefs = briefs.filter((brief) => !isBriefNotReady(brief));
  const notReadyCount = briefs.length - readyBriefs.length;
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Market Signals · Briefs"
        title="Reusable intelligence with its sources attached"
        description="Briefs preserve the exact evidence and insight versions used, so they can be regenerated without rewriting history."
      />
      <div className="ci-scope-toggle">
        <span>Briefs for active companies are shown by default.</span>
        <Link className="button secondary" href={showArchived ? "/competitive-intelligence/briefs" : "/competitive-intelligence/briefs?showArchived=1"}>
          {showArchived ? "Hide archived" : "Show archived"}
        </Link>
      </div>
      <Section
        title="Competitive briefs"
        description={`${readyBriefs.length} saved version${readyBriefs.length === 1 ? "" : "s"}${notReadyCount ? ` · ${notReadyCount} not ready yet, hidden` : ""}`}
      >
        <div className="ci-brief-grid">
          {readyBriefs.length ? readyBriefs.map((brief) => (
            <Link href={`/competitive-intelligence/briefs/${brief.id}`} key={brief.id}>
              <div className="ci-record-topline"><span>{brief.companyName}{status.get(brief.companyId) === "archived" ? " · archived/read-only" : ""}</span><span>v{brief.version}</span></div>
              <h3>{brief.title}</h3>
              <p>{brief.evidenceCount} evidence source{brief.evidenceCount === 1 ? "" : "s"} · {formatCiDate(brief.generatedAt)}</p>
              <span className="ci-open-link">Open brief →</span>
            </Link>
          )) : notReadyCount ? (
            <div className="empty-state ci-empty-wide"><strong>No briefs ready yet</strong><p>{notReadyCount} brief{notReadyCount === 1 ? "" : "s"} generated so far {notReadyCount === 1 ? "doesn't" : "don't"} have enough evidence yet. Capture more evidence, then regenerate.</p></div>
          ) : <div className="empty-state ci-empty-wide"><strong>No briefs generated</strong><p>Open a company profile and generate an evidence-backed brief.</p></div>}
        </div>
      </Section>
    </div>
  );
}
