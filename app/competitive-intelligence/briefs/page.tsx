import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, Section } from "../../../components/ui";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Briefs · Competitive Intelligence" };
export const dynamic = "force-dynamic";

export default async function BriefsPage() {
  const briefs = await getCiRepository().listBriefs();
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Competitive Intelligence · Briefs"
        title="Reusable intelligence with its sources attached"
        description="Briefs preserve the exact evidence and insight versions used, so they can be regenerated without rewriting history."
      />
      <Section title="Competitive briefs" description={`${briefs.length} saved version${briefs.length === 1 ? "" : "s"}`}>
        <div className="ci-brief-grid">
          {briefs.length ? briefs.map((brief) => (
            <Link href={`/competitive-intelligence/briefs/${brief.id}`} key={brief.id}>
              <div className="ci-record-topline"><span>{brief.companyName}</span><span>v{brief.version}</span></div>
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

