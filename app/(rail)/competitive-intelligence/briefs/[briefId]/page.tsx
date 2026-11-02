import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CopyBriefButton } from "../../../../../components/competitive-intelligence-actions";
import { BriefContent, formatCiDate } from "../../../../../components/competitive-intelligence-ui";
import { DetailHeader, Pill } from "../../../../../components/rail/primitives";
import { getCiRepository } from "../../../../../lib/competitive-intelligence/repository";
import { briefReadiness, isBriefNotReady } from "../../../../../lib/competitive-intelligence/stakeholder-brief";
import { WorkingContextLink as Link } from "../../../../../components/rail/working-context-link";

export const metadata: Metadata = { title: "Competitive brief · Market dossier" };
export const dynamic = "force-dynamic";

export default async function BriefDetailPage({ params }: { params: Promise<{ briefId: string }> }) {
  const { briefId } = await params;
  const brief = await getCiRepository().getBrief(briefId);
  if (!brief) notFound();
  return (
    <div className="page-stack ci-page">
      <DetailHeader
        back={{ href: "/context?tab=dossiers", label: "Dossiers and briefs" }}
        badges={<><Pill tone="info">{brief.companyName}</Pill><Pill tone={brief.status === "active" ? "success" : "neutral"}>{brief.status}</Pill></>}
        title={brief.title}
        description={`Version ${brief.version} · generated ${formatCiDate(brief.generatedAt)} · ${brief.evidenceCount} evidence sources`}
        actions={
          <>
            <CopyBriefButton markdown={brief.contentMarkdown} />
            <a className="button primary" href={`/api/v1/competitive-intelligence/briefs/${brief.id}/download`}>Download saved .md</a>
          </>
        }
      />
      {brief.status !== "active" || isBriefNotReady(brief) ? <section role="status" className="rounded-lg border border-line p-4">
        <p>{brief.status !== "active" ? "Historical version, not a current briefing. " : ""}{briefReadiness(brief).missing.join(" ")}</p>
        <Link prefetch={false} href={`/competitive-intelligence/companies/${brief.companyId}`} className="text-brand-ink underline">Inspect inputs and compose a current briefing</Link>
      </section> : null}
      <BriefContent markdown={brief.contentMarkdown} />
    </div>
  );
}
