import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StakeholderHeadlineCard } from "../../../../../../components/competitive-intelligence-stakeholder-ui";
import { BriefContent, formatCiDate } from "../../../../../../components/competitive-intelligence-ui";
import { PageHeader, Section } from "../../../../../../components/ui";
import { getCiRepository } from "../../../../../../lib/competitive-intelligence/repository";
import {
  isBriefNotReady,
  briefReadiness,
  parseWhatChangedHeadlines,
  stripBriefSections,
} from "../../../../../../lib/competitive-intelligence/stakeholder-brief";

export const metadata: Metadata = { title: "Briefing · Market dossier" };
export const dynamic = "force-dynamic";

export default async function CompanyBriefingPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) notFound();
  const [briefs, insights] = await Promise.all([
    repository.listBriefs(companyId),
    repository.listInsights({ companyId, limit: 5 }),
  ]);
  const brief = briefs.find((item) => item.status === "active") ?? null;
  const insightByTitle = new Map(insights.map((insight) => [insight.title, insight]));

  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Market dossier · Briefing"
        title={company.name}
        description="What changed, why it matters, and what to do about it."
      />
      {!brief ? (
        <div className="empty-state ci-empty-wide">
          <strong>No briefing yet</strong>
          <p>No current briefing is available for {company.name}. Historical versions are not current outputs.</p>
          <Link prefetch={false} className="text-link" href={`/context?tab=dossiers&scope=${encodeURIComponent(company.id)}#briefs`}>Inspect briefing history</Link>
          <Link prefetch={false} className="text-link" href={`/competitive-intelligence/companies/${company.id}`}>Open company inputs and compose a briefing</Link>
        </div>
      ) : isBriefNotReady(brief) ? (
        <div className="empty-state ci-empty-wide">
          <strong>{briefReadiness(brief).status === "unverified" ? "Readiness not verified" : "Not enough evidence yet"}</strong>
          <p>{briefReadiness(brief).missing.join(" ")}</p>
          <p>Checked {formatCiDate(brief.generatedAt)}. This saved version is not a verified current briefing.</p>
          <Link prefetch={false} className="text-link" href={`/exploration?tab=evidence&scope=${encodeURIComponent(company.id)}`}>Inspect captured evidence / analyze inputs</Link>
          <Link prefetch={false} className="text-link" href={`/competitive-intelligence/companies/${company.id}`}>Open company and recompose</Link>
          <Link prefetch={false} className="text-link" href={`/competitive-intelligence/briefs/${brief.id}`}>Inspect saved version and provenance</Link>
        </div>
      ) : (
        <>
          {parseWhatChangedHeadlines(brief.contentMarkdown).length ? (
            <Section title="Headline signals" description={`As of ${formatCiDate(brief.generatedAt)}`}>
              <div className="ci-card-grid">
                {parseWhatChangedHeadlines(brief.contentMarkdown).map((headline) => (
                  <StakeholderHeadlineCard
                    key={headline.title}
                    headline={headline}
                    insight={insightByTitle.get(headline.title) ?? null}
                  />
                ))}
              </div>
            </Section>
          ) : null}
          <BriefContent markdown={stripBriefSections(brief.contentMarkdown, ["Provenance"])} />
          <div className="page-actions">
            <Link prefetch={false} className="button secondary" href={`/competitive-intelligence/briefs/${brief.id}`}>
              View full brief &amp; sources
            </Link>
            <Link prefetch={false} className="button secondary" href={`/competitive-intelligence/companies/${company.id}`}>
              Open full company workspace
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
