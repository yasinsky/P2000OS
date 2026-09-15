import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AddSourceForm,
  ApiActionButton,
  CompanyEditGate,
  CompanyProfileForm,
  CompanyLogoForm,
  CompanyFactDiscoveryForm,
  CompanyProfileReview,
  CompanyProfileScanAction,
} from "../../../../components/competitive-intelligence-actions";
import { CompanyLogo } from "../../../../components/company-logo";
import { EvidenceProfileProposalReview } from "../../../../components/competitive-intelligence-recovery-actions";
import {
  EvidenceCard,
  InsightCard,
  SourceStatus,
  formatCiDate,
} from "../../../../components/competitive-intelligence-ui";
import { Badge, PageHeader, Section } from "../../../../components/ui";
import { getCiRepository } from "../../../../lib/competitive-intelligence/repository";
import { CI_PROFILE_SCAN_QUOTA_SCOPE } from "../../../../lib/ai-routing/quota-advisor";
import { getServerAiQuotaAdvisor } from "../../../../lib/ai-routing/service";

export const metadata: Metadata = { title: "Company · Market Signals" };
export const revalidate = 30;

export default async function CompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ proposal?: string; scan?: string }>;
}) {
  const { companyId } = await params;
  const query = await searchParams;
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) notFound();
  const [sources, evidence, insights, scans, revisions, proposals, knowledgeItems, scanCostAdvice] = await Promise.all([
    repository.listSources(companyId),
    repository.listEvidence({ companyId, limit: 12 }),
    repository.listInsights({ companyId, limit: 8 }),
    repository.listCompanyProfileScans(companyId),
    repository.listCompanyProfileRevisions(companyId),
    repository.listProfileProposals({ companyId }),
    repository.listCompanyKnowledgeItems(companyId),
    (async () => {
      try {
        return await getServerAiQuotaAdvisor().getActionCostAdvice({
            scopeType: "framework",
            scopeId: CI_PROFILE_SCAN_QUOTA_SCOPE,
            moduleId: "competitor-intelligence",
            taskKind: "extraction",
            ceilingUsd: 0.2,
          });
      } catch (error) {
        console.warn({
          component: "ai_quota_advisor",
          event: "page_widget_unavailable",
          page: "app/competitive-intelligence/companies/[companyId]/page.tsx",
          message: error instanceof Error ? error.message : "Unknown quota advisor error",
        });
        return null;
      }
    })(),
  ]);
  const latestScan = scans[0] ?? null;
  const reviewScan = query.scan
    ? scans.find(
        (scan) => scan.id === query.scan && scan.status === "pending_review",
      ) ?? null
    : scans.find((scan) => scan.status === "pending_review") ?? null;
  const pendingSuggestions = scans.reduce(
    (count, scan) =>
      count + scan.suggestions.filter((suggestion) => suggestion.status === "pending").length,
      0,
  ) + scans.reduce(
    (count, scan) => count + (scan.knowledgeCandidates ?? []).filter(
      (candidate) => candidate.status === "pending",
    ).length,
      0,
  ) + proposals.reduce(
    (count, proposal) =>
      count + proposal.suggestions.filter((suggestion) => suggestion.status === "pending").length,
    0,
  );
  const pendingProposals = proposals.filter((proposal) => proposal.status === "pending_review");
  const selectedProposal = query.proposal
    ? pendingProposals.find((proposal) => proposal.id === query.proposal)
    : null;
  const orderedProposals = selectedProposal
    ? [selectedProposal, ...pendingProposals.filter((proposal) => proposal.id !== selectedProposal.id)]
    : pendingProposals;
  const collectedCount = latestScan?.evidence.filter((item) => item.evidenceId).length ?? 0;
  const failedCount = latestScan?.evidence.filter((item) => item.collectionStatus === "failed").length ?? 0;
  return (
    <div className="page-stack ci-page">
      <div className="back-row"><Link href={`/competitive-intelligence/companies${company.category === "industry_governance" ? "?category=industry_governance" : ""}`}>← Companies</Link></div>
      <PageHeader
        eyebrow={`Market Signals · ${company.status}`}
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
              disabled={company.status === "archived"}
              costAdvice={scanCostAdvice}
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
      <div className="ci-company-identity">
        <CompanyLogo name={company.name} logoUrl={company.logoUrl} size="large" />
        <div><span>{company.category === "competitor" ? "Competitor" : "Industry governance"}</span><strong>{company.organisationType ?? "Organisation"}</strong><small>Logo: {company.logoSource ?? "initials fallback"}</small></div>
      </div>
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
          {company.status === "active"
            ? (
              <CompanyEditGate
                companyId={company.id}
                lockedMessage="Manual edits are disabled until the running scan or analysis finishes, so it can't be overwritten mid-update."
              >
                <CompanyProfileForm company={company} />
                <CompanyLogoForm company={company} />
              </CompanyEditGate>
            )
            : <div className="empty-state"><strong>Archived · read-only</strong><p>Configuration and history are retained. Restore the company to edit its profile.</p></div>}
        </Section>
        <Section
          title="Collection & analysis status"
          description="Direct public pages first; blocked sites fall back to bounded, citation-preserving web discovery."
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
                {collectedCount} evidence item{collectedCount === 1 ? "" : "s"} stored
                {failedCount
                  ? collectedCount
                    ? ` · ${failedCount} later collection ${failedCount === 1 ? "step" : "steps"} failed (partial success)`
                    : ` · collection failed before any page was stored`
                  : " · no collection failures"}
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
      {company.category === "industry_governance" ? (
        <Section
          title="Governance structure & official updates"
          description="Recognised relationships stay linked to their source; update locations feed the existing evidence scan."
        >
          <div className="ci-governance-grid">
            <div>
              <h3>Relationships · {company.relationships.length}</h3>
              {company.relationships.length ? company.relationships.map((relationship, index) => (
                <article key={`${relationship.name}-${index}`}>
                  <strong>{relationship.name}</strong>
                  <span>{relationship.relationshipType.replaceAll("_", " ")} · {relationship.verificationState.replaceAll("_", " ")}</span>
                  <a href={relationship.sourceUrl} target="_blank" rel="noreferrer">Source ↗</a>
                </article>
              )) : <p>No sourced relationships found yet.</p>}
            </div>
            <div>
              <h3>Official update locations · {company.updateSources.length}</h3>
              {company.updateSources.length ? company.updateSources.map((source) => (
                <article key={source.url}>
                  <strong>{source.label}</strong>
                  <span>{source.sourceType.replaceAll("_", " ")}</span>
                  <a href={source.url} target="_blank" rel="noreferrer">{new URL(source.url).hostname} ↗</a>
                </article>
              )) : <p>No official update locations confirmed yet.</p>}
            </div>
          </div>
        </Section>
      ) : null}
      <Section
        title="Discover additional facts"
        description="Search by PMM topic across official and trusted sources, then turn cited findings into reusable company knowledge."
      >
        {company.status === "active" ? (
          <CompanyFactDiscoveryForm companyId={company.id} />
        ) : (
          <div className="empty-state"><strong>Archived · read-only</strong><p>Restore the company before running targeted research.</p></div>
        )}
      </Section>
      {reviewScan ? (
        <div id="profile-scan-review">
          <Section
            title={`Review enrichment · ${reviewScan.suggestions.filter((item) => item.status === "pending").length + (reviewScan.knowledgeCandidates ?? []).filter((item) => item.status === "pending").length} pending`}
            description="Accept high-confidence facts in bulk, handle exceptions, and apply profile changes and knowledge items together."
          >
            <CompanyProfileReview company={company} scan={reviewScan} />
          </Section>
        </div>
      ) : null}
      <Section
        title={`Company knowledge · ${knowledgeItems.length}`}
        description="Accepted facts remain connected to immutable evidence and their original public sources."
      >
        <div className="ci-knowledge-list">
          {knowledgeItems.length ? knowledgeItems.map((item) => (
            <article key={item.id}>
              <div>
                <Badge tone={item.confidence >= 80 ? "positive" : "neutral"}>
                  {item.topic.replaceAll("-", " ")}
                </Badge>
                <strong>{item.statement}</strong>
                <span>{item.confidence}% confidence · {item.sources.length} source{item.sources.length === 1 ? "" : "s"}</span>
              </div>
              <div className="ci-knowledge-sources">
                {item.sources.map((source) => (
                  <span key={source.id}>
                    <Link href={`/competitive-intelligence/evidence/${source.evidenceId}`}>Evidence</Link>
                    {" · "}
                    <a href={source.sourceUrl} target="_blank" rel="noreferrer">Source ↗</a>
                  </span>
                ))}
              </div>
            </article>
          )) : (
            <div className="empty-state"><strong>No accepted facts yet</strong><p>Run targeted research, review the top findings, and accepted facts will appear here with their sources.</p></div>
          )}
        </div>
      </Section>
      {orderedProposals.length ? (
        <Section
          title={`Evidence-backed profile review · ${pendingSuggestions} pending`}
          description="Accept, edit, or reject every suggestion. The complete decision set applies atomically and retains evidence provenance."
          className="ci-capture-panel"
        >
          <div id="profile-review" className="ci-review-list">
            {orderedProposals.map((proposal) => (
              <div key={proposal.id}>
                <div className="ci-record-topline"><span>Evidence proposal v{proposal.version}</span><code>{proposal.id}</code></div>
                <EvidenceProfileProposalReview company={company} proposal={proposal} />
              </div>
            ))}
          </div>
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
                {company.status === "active" ? <ApiActionButton
                  endpoint={`/api/v1/competitive-intelligence/sources/${source.id}/scan`}
                  pendingLabel="Capturing…"
                  success="Source check completed."
                >
                  Capture now
                </ApiActionButton> : <Badge tone="neutral">Suspended</Badge>}
              </div>
            )) : <div className="empty-state"><strong>No sources configured</strong><p>Add a public website, newsroom, blog, or release-notes page.</p></div>}
          </div>
        </Section>
        <Section title="Add monitoring source">
          {company.status === "active"
            ? <AddSourceForm companyId={company.id} category={company.category} />
            : <div className="empty-state"><strong>Archived · read-only</strong><p>Restore the company before adding a source.</p></div>}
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
