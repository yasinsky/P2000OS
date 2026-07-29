import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AddSourceForm,
  ApiActionButton,
  CompanyProfileForm,
  CompanyProfileReview,
  CompanyProfileScanAction,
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

export default async function CompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ scan?: string }>;
}) {
  const { companyId } = await params;
  const query = await searchParams;
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) notFound();
  const [sources, evidence, insights, scans, revisions] = await Promise.all([
    repository.listSources(companyId),
    repository.listEvidence({ companyId, limit: 12 }),
    repository.listInsights({ companyId, limit: 8 }),
    repository.listCompanyProfileScans(companyId),
    repository.listCompanyProfileRevisions(companyId),
  ]);
  const latestScan = scans[0] ?? null;
  const pendingSuggestions = scans.reduce(
    (count, scan) =>
      count + scan.suggestions.filter((suggestion) => suggestion.status === "pending").length,
    0,
  );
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
            <CompanyProfileScanAction
              companyId={company.id}
              hasScans={scans.length > 0}
              autoStartInitial={query.scan === "initial"}
              disabled={company.status === "archived"}
            />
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
        <div><span>Latest profile scan</span><strong>{latestScan?.status.replaceAll("_", " ") ?? "Not scanned"}</strong></div>
        <div><span>Pending suggestions</span><strong>{pendingSuggestions}</strong></div>
        <div><span>Profile revisions</span><strong>{revisions.length}</strong></div>
      </div>
      <div className="ci-two-column ci-two-column--wide">
        <Section
          title="Company profile"
          description="Manual values are versioned and never overwritten by a scan."
        >
          <CompanyProfileForm company={company} />
        </Section>
        <Section
          title="Collection & analysis status"
          description="Homepage plus at most five deterministically selected same-domain pages."
        >
          {latestScan ? (
            <div className="ci-scan-summary">
              <div>
                <Badge
                  tone={
                    latestScan.status === "completed"
                      ? "positive"
                      : latestScan.status === "failed" || latestScan.status === "unresolved"
                        ? "danger"
                        : "neutral"
                  }
                >
                  {latestScan.status.replaceAll("_", " ")}
                </Badge>
                <strong>{latestScan.trigger} scan · {formatCiDate(latestScan.startedAt)}</strong>
              </div>
              <p>
                {latestScan.evidence.filter((item) => item.evidenceId).length} page
                {latestScan.evidence.filter((item) => item.evidenceId).length === 1 ? "" : "s"} collected
                {" · "}
                {latestScan.evidence.filter((item) => item.collectionStatus === "failed").length} partial failure
                {latestScan.evidence.filter((item) => item.collectionStatus === "failed").length === 1 ? "" : "s"}
              </p>
              {latestScan.unresolvedReason ? <p>{latestScan.unresolvedReason}</p> : null}
              {latestScan.safeErrorCode ? <code>{latestScan.safeErrorCode}</code> : null}
              {latestScan.providerId || latestScan.modelId ? (
                <p>AI: {latestScan.providerId ?? "provider"} / {latestScan.modelId ?? "model"} · policy {latestScan.policyVersion ?? "unknown"}</p>
              ) : null}
            </div>
          ) : (
            <div className="empty-state">
              <strong>No company-profile scan yet</strong>
              <p>Add a public website, then run the bounded initial scan.</p>
            </div>
          )}
        </Section>
      </div>
      {latestScan?.status === "pending_review" ? (
        <Section
          title={`Review profile suggestions · ${latestScan.suggestions.filter((item) => item.status === "pending").length} pending`}
          description="Current and proposed values stay separate until every decision is explicitly applied."
        >
          <CompanyProfileReview company={company} scan={latestScan} />
        </Section>
      ) : null}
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
      {scans.length || revisions.length ? (
        <Section title="Scan and review history" description="Collection, routing, suggestions, and profile revisions are retained.">
          <div className="ci-history-list">
            {scans.map((scan) => (
              <div key={scan.id}>
                <span />
                <div>
                  <strong>{scan.trigger} profile scan · {scan.status.replaceAll("_", " ")}</strong>
                  <p>
                    {formatCiDate(scan.startedAt)} · {scan.evidence.length} collection result
                    {scan.evidence.length === 1 ? "" : "s"} · {scan.suggestions.length} suggestion
                    {scan.suggestions.length === 1 ? "" : "s"}
                    {scan.reviewOutcome ? ` · ${scan.reviewOutcome.replaceAll("_", " ")}` : ""}
                  </p>
                  <code>{scan.id}{scan.taskId ? ` · task ${scan.taskId}` : ""}</code>
                </div>
              </div>
            ))}
            {revisions.map((revision) => (
              <div key={revision.id}>
                <span />
                <div>
                  <strong>{revision.source} profile revision</strong>
                  <p>{formatCiDate(revision.createdAt)}{revision.scanId ? ` · scan ${revision.scanId}` : ""}</p>
                  <code>{revision.id}</code>
                </div>
              </div>
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
}
