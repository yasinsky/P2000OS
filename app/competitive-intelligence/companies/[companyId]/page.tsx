import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AddSourceForm,
  ApiActionButton,
} from "../../../../components/competitive-intelligence-actions";
import {
  EvidenceCard,
  InsightCard,
  SourceStatus,
  formatCiDate,
} from "../../../../components/competitive-intelligence-ui";
import { Badge, PageHeader, Section } from "../../../../components/ui";
import { getCiRepository } from "../../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Company · Competitive Intelligence" };
export const dynamic = "force-dynamic";

export default async function CompanyPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) notFound();
  const [sources, evidence, insights, briefs] = await Promise.all([
    repository.listSources(companyId),
    repository.listEvidence({ companyId, limit: 12 }),
    repository.listInsights({ companyId, limit: 8 }),
    repository.listBriefs(companyId),
  ]);
  return (
    <div className="page-stack ci-page">
      <div className="back-row"><Link href="/competitive-intelligence/companies">← Companies</Link></div>
      <PageHeader
        eyebrow={`Competitive Intelligence · ${company.status}`}
        title={company.name}
        description={company.notes || "Evidence-backed competitor profile. Facts and interpretations remain traceable to immutable sources."}
        actions={
          <>
            <ApiActionButton
              endpoint={`/api/v1/competitive-intelligence/companies/${company.id}`}
              body={{ status: company.status === "active" ? "archived" : "active" }}
              pendingLabel="Updating…"
              success={company.status === "active" ? "Company archived." : "Company restored."}
              className="button secondary"
              method="PATCH"
            >
              {company.status === "active" ? "Archive company" : "Restore company"}
            </ApiActionButton>
            <ApiActionButton
              endpoint={`/api/v1/competitive-intelligence/companies/${company.id}/briefs`}
              pendingLabel="Generating…"
              success="Competitive brief generated."
              className="button primary"
              redirectResult={{
                key: "briefId",
                prefix: "/competitive-intelligence/briefs/",
              }}
            >
              Generate brief
            </ApiActionButton>
          </>
        }
      />
      <div className="ci-profile-strip">
        <div><span>Website</span>{company.websiteUrl ? <a href={company.websiteUrl} target="_blank" rel="noreferrer">{new URL(company.websiteUrl).hostname} ↗</a> : <strong>Not configured</strong>}</div>
        <div><span>Evidence versions</span><strong>{evidence.length}</strong></div>
        <div><span>Active insights</span><strong>{insights.length}</strong></div>
        <div><span>Latest brief</span><strong>{briefs[0] ? `v${briefs[0].version}` : "None"}</strong></div>
      </div>
      <div className="ci-two-column ci-two-column--wide">
        <Section title="Monitored sources" description="Public HTML/text only in v1">
          <div className="ci-source-list">
            {sources.length ? sources.map((source) => (
              <div key={source.id}>
                <div>
                  <strong>{source.label}</strong>
                  <a href={source.canonicalUrl} target="_blank" rel="noreferrer">{source.canonicalUrl}</a>
                  <span>Last checked: {formatCiDate(source.lastCheckedAt)}</span>
                </div>
                <SourceStatus source={source} />
                <ApiActionButton
                  endpoint={`/api/v1/competitive-intelligence/sources/${source.id}/scan`}
                  pendingLabel="Capturing…"
                  success="Source check completed."
                >
                  Capture now
                </ApiActionButton>
              </div>
            )) : <div className="empty-state"><strong>No sources configured</strong><p>Add a public website, newsroom, blog, or release-notes page.</p></div>}
          </div>
        </Section>
        <Section title="Add monitoring source">
          <AddSourceForm companyId={company.id} />
        </Section>
      </div>
      <Section title="Recent intelligence" action={<Link className="text-link" href={`/competitive-intelligence/insights?company=${company.id}`}>All insights →</Link>}>
        <div className="ci-insight-list">
          {insights.length ? insights.map((insight) => <InsightCard insight={insight} key={insight.id} />) : <div className="empty-state"><strong>No completed insights</strong><p>Analyze captured evidence. If AI is unavailable, PMM OS records an unresolved analysis instead of fabricating an answer.</p></div>}
        </div>
      </Section>
      <Section title="Activity timeline" description="Evidence versions are preserved rather than overwritten">
        <div className="ci-timeline">
          {evidence.length ? evidence.map((item) => (
            <div key={item.id}>
              <time>{formatCiDate(item.publishedAt ?? item.retrievedAt)}</time>
              <span />
              <div><EvidenceCard evidence={item} /></div>
            </div>
          )) : <div className="empty-state"><strong>No activity captured</strong></div>}
        </div>
      </Section>
      {company.legalEntities.length || company.productUrls.length || company.socialUrls.length ? (
        <Section title="Configured identity" description="Used for deterministic enrichment and source discovery context">
          <dl className="detail-list">
            <div><dt>Legal entities</dt><dd>{company.legalEntities.join(", ") || "None"}</dd></div>
            <div><dt>Product URLs</dt><dd>{company.productUrls.join(", ") || "None"}</dd></div>
            <div><dt>Social URLs</dt><dd>{company.socialUrls.join(", ") || "None"}</dd></div>
            <div><dt>Status</dt><dd><Badge tone={company.status === "active" ? "positive" : "neutral"}>{company.status}</Badge></dd></div>
          </dl>
        </Section>
      ) : null}
    </div>
  );
}
