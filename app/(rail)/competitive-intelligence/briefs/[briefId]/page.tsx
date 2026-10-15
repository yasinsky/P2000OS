import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CopyBriefButton } from "../../../../../components/competitive-intelligence-actions";
import { BriefContent, formatCiDate } from "../../../../../components/competitive-intelligence-ui";
import { Badge } from "../../../../../components/ui";
import { getCiRepository } from "../../../../../lib/competitive-intelligence/repository";
import { isBriefNotReady } from "../../../../../lib/competitive-intelligence/stakeholder-brief";

export const metadata: Metadata = { title: "Competitive brief · Market dossier" };
export const revalidate = 30;

export default async function BriefDetailPage({ params }: { params: Promise<{ briefId: string }> }) {
  const { briefId } = await params;
  const brief = await getCiRepository().getBrief(briefId);
  if (!brief) notFound();
  return (
    <div className="page-stack ci-page">
      <div className="back-row"><Link href="/competitive-intelligence/briefs">← Briefs</Link></div>
      <div className="ci-brief-heading">
        <div>
          <div className="badge-row"><Badge tone="info">{brief.companyName}</Badge><Badge tone={brief.status === "active" ? "positive" : "neutral"}>{brief.status}</Badge></div>
          <h1>{brief.title}</h1>
          <p>Version {brief.version} · generated {formatCiDate(brief.generatedAt)} · {brief.evidenceCount} evidence sources</p>
        </div>
        {isBriefNotReady(brief) ? null : (
          <div className="page-actions">
            <CopyBriefButton markdown={brief.contentMarkdown} />
            <a className="button primary" href={`/api/v1/competitive-intelligence/briefs/${brief.id}/download`}>Download .md</a>
          </div>
        )}
      </div>
      <BriefContent markdown={brief.contentMarkdown} />
    </div>
  );
}
