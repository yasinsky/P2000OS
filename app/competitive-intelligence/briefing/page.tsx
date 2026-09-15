import type { Metadata } from "next";
import Link from "next/link";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { PageHeader, Section } from "../../../components/ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { isBriefNotReady } from "../../../lib/competitive-intelligence/stakeholder-brief";

export const metadata: Metadata = { title: "Briefing · Market Signals" };
export const revalidate = 30;

export default async function BriefingPickerPage() {
  const repository = getCiRepository();
  const allBriefs = await repository.listBriefs();
  const latestByCompany = new Map<string, (typeof allBriefs)[number]>();
  for (const brief of allBriefs) {
    const current = latestByCompany.get(brief.companyId);
    if (!current || (brief.status === "active" && current.status !== "active")) {
      latestByCompany.set(brief.companyId, brief);
    }
  }
  const briefed = [...latestByCompany.values()].filter((brief) => !isBriefNotReady(brief));

  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Market Signals · Briefing"
        title="What's changed with the companies you're tracking"
        description="Plain-language briefings for stakeholders — what changed, why it matters, and what to do about it."
      />
      <Section title="Company briefings" description={`${briefed.length} available`}>
        <div className="ci-brief-grid">
          {briefed.length ? briefed.map((brief) => (
            <Link href={`/competitive-intelligence/companies/${brief.companyId}/briefing`} key={brief.companyId}>
              <div className="ci-record-topline"><span>{brief.companyName}</span></div>
              <h3>{brief.companyName}</h3>
              <p>Updated {formatCiDate(brief.generatedAt)}</p>
              <span className="ci-open-link">Open briefing →</span>
            </Link>
          )) : <div className="empty-state ci-empty-wide"><strong>No briefings ready yet</strong><p>Briefings appear here once a company has enough evidence for a reliable brief.</p></div>}
        </div>
      </Section>
    </div>
  );
}
