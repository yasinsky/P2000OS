import type { Metadata } from "next";
import Link from "next/link";
import { ApiActionButton } from "../../../components/competitive-intelligence-actions";
import { SourceStatus, formatCiDate } from "../../../components/competitive-intelligence-ui";
import { PageHeader, Section } from "../../../components/ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Sources · Competitive Intelligence" };
export const dynamic = "force-dynamic";

export default async function SourcesPage() {
  const sources = await getCiRepository().listSources();
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Competitive Intelligence · Sources"
        title="Monitoring sources and retrieval health"
        description="Public HTML and plain text are supported in v1. Authenticated, binary, social API, and oversized sources are recorded as explicit review states."
      />
      <Section title="Configured sources" description={`${sources.length} public source${sources.length === 1 ? "" : "s"}`}>
        <div className="ci-source-table">
          <div className="ci-source-table-head"><span>Source</span><span>Status</span><span>Last checked</span><span>Next due</span><span /></div>
          {sources.length ? sources.map((source) => (
            <div key={source.id}>
              <div><strong>{source.label}</strong><Link href={`/competitive-intelligence/companies/${source.companyId}`}>{source.companyName}</Link><a href={source.canonicalUrl} target="_blank" rel="noreferrer">{source.canonicalUrl}</a></div>
              <SourceStatus source={source} />
              <span>{formatCiDate(source.lastCheckedAt)}</span>
              <span>{formatCiDate(source.nextDueAt)}</span>
              <ApiActionButton endpoint={`/api/v1/competitive-intelligence/sources/${source.id}/scan`} pendingLabel="Capturing…" success="Source check completed.">Capture</ApiActionButton>
            </div>
          )) : <div className="empty-state ci-empty-wide"><strong>No sources configured</strong><p>Add sources from a company profile.</p></div>}
        </div>
      </Section>
      <div className="source-note"><span>i</span><p><strong>Scheduling is honest by design.</strong> The module exposes a protected due-scan endpoint, but this deployment does not claim continuous monitoring until a scheduler is configured.</p></div>
    </div>
  );
}

