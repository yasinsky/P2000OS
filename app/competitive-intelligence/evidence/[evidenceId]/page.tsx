import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AnnotationForm,
  ApiActionButton,
  ClassificationForm,
} from "../../../../components/competitive-intelligence-actions";
import { formatCiDate } from "../../../../components/competitive-intelligence-ui";
import { EvidenceProfileProposalForm } from "../../../../components/competitive-intelligence-recovery-actions";
import { Badge, Section } from "../../../../components/ui";
import { getCiRepository } from "../../../../lib/competitive-intelligence/repository";
import { CI_EVIDENCE_PROPOSAL_QUOTA_SCOPE } from "../../../../lib/ai-routing/quota-advisor";
import { getServerAiQuotaAdvisor } from "../../../../lib/ai-routing/service";

export const metadata: Metadata = { title: "Evidence detail · Market dossier" };
export const revalidate = 30;

export default async function EvidenceDetailPage({ params }: { params: Promise<{ evidenceId: string }> }) {
  const { evidenceId } = await params;
  const repository = getCiRepository();
  const evidence = await repository.getEvidence(evidenceId);
  if (!evidence) notFound();
  const [annotations, proposalCostAdvice] = await Promise.all([
    repository.listAnnotations("evidence", evidenceId),
    (async () => {
      try {
        return await getServerAiQuotaAdvisor().getActionCostAdvice({
            scopeType: "framework",
            scopeId: CI_EVIDENCE_PROPOSAL_QUOTA_SCOPE,
            moduleId: "competitor-intelligence",
            taskKind: "extraction",
            ceilingUsd: 0.2,
          });
      } catch (error) {
        console.warn({
          component: "ai_quota_advisor",
          event: "page_widget_unavailable",
          page: "app/competitive-intelligence/evidence/[evidenceId]/page.tsx",
          message: error instanceof Error ? error.message : "Unknown quota advisor error",
        });
        return null;
      }
    })(),
  ]);
  const searchGrounded =
    evidence.metadata.acquisition === "search_grounded_discovery";
  const searchCitations = Array.isArray(evidence.metadata.citations)
    ? evidence.metadata.citations.flatMap((value) => {
        if (!value || typeof value !== "object") return [];
        const citation = value as Record<string, unknown>;
        return typeof citation.url === "string"
          ? [{
              url: citation.url,
              title:
                typeof citation.title === "string"
                  ? citation.title
                  : citation.url,
            }]
          : [];
      })
    : [];
  return (
    <div className="page-stack ci-page">
      <div className="back-row"><Link href="/competitive-intelligence/evidence">← Evidence library</Link></div>
      <div className="detail-heading">
        <div>
          <div className="badge-row">
            <Badge tone="info">{evidence.companyName}</Badge>
            <Badge tone={evidence.processingStatus === "completed" ? "positive" : evidence.processingStatus === "unresolved" ? "warning" : "neutral"}>{evidence.processingStatus.replaceAll("_", " ")}</Badge>
            {evidence.duplicateOfId ? <Badge tone="neutral">Exact duplicate linked</Badge> : null}
            {evidence.companyStatus === "archived" ? <Badge tone="neutral">Archived · read-only</Badge> : null}
            {evidence.reviewedAt ? <Badge tone="info">Reviewed</Badge> : null}
            {evidence.profileLinkedAt ? <Badge tone="positive">Profile-linked</Badge> : null}
            {searchGrounded ? <Badge tone="warning">Secondary · search-grounded</Badge> : null}
          </div>
          <h1>{evidence.title}</h1>
          <p>Immutable evidence {evidence.id} · version {evidence.versionNumber}</p>
        </div>
        {evidence.companyStatus !== "archived" && !searchGrounded ? <ApiActionButton
          endpoint={`/api/v1/competitive-intelligence/evidence/${evidence.id}/process`}
          pendingLabel="Analyzing…"
          success="Evidence processing finished."
          className="button primary"
        >
          {evidence.processingStatus === "unresolved" ? "Retry AI analysis" : "Run AI analysis"}
        </ApiActionButton> : null}
      </div>
      <div className="ci-evidence-meta">
        <div><span>Published</span><strong>{formatCiDate(evidence.publishedAt)}</strong></div>
        <div><span>Retrieved</span><strong>{formatCiDate(evidence.retrievedAt)}</strong></div>
        <div><span>Media type</span><strong>{evidence.mediaType}</strong></div>
        <div><span>Language</span><strong>{evidence.language ?? "Unknown"}</strong></div>
      </div>
      <div className="ci-command-strip"><div><strong>Connect this evidence to a buyer</strong><span>Propose a source-backed update to shared persona knowledge.</span></div><Link className="button secondary" href={`/competitive-intelligence/personas?evidence=${encodeURIComponent(evidence.id)}`}>Update a persona ↗</Link></div>
      <div className="ci-two-column ci-two-column--wide">
        <Section title="Normalized readable text" description="Deterministic derivative used for search and analysis.">
          <pre className="ci-evidence-text">{evidence.normalizedContent}</pre>
        </Section>
        <Section title="Provenance and integrity">
          {searchGrounded ? (
            <div className="ci-archive-provenance">
              <strong>Search-grounded secondary report</strong>
              <p>
                This text was generated from indexed search results. It is not a
                direct copy of the cited pages and requires human review.
              </p>
              {searchCitations.length ? (
                <ul>
                  {searchCitations.map((citation) => (
                    <li key={citation.url}>
                      <a
                        className="text-link"
                        href={citation.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {citation.title} ↗
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {evidence.archiveProvenance ? (
            <div className="ci-archive-provenance">
              <strong>Archived snapshot · {evidence.archiveProvenance.archiveHost}</strong>
              <p>Snapshot-dated evidence may be stale and must not be read as a current live-page claim.</p>
            </div>
          ) : null}
          <dl className="detail-list ci-detail-single">
            <div><dt>Original URL</dt><dd>{evidence.originalUrl ? <a className="text-link" href={evidence.originalUrl} target="_blank" rel="noreferrer">{evidence.originalUrl} ↗</a> : searchGrounded ? "No direct original; inspect cited sources above" : "User-submitted text"}</dd></div>
            <div><dt>Canonical URL</dt><dd>{evidence.canonicalUrl ?? "Not available"}</dd></div>
            <div><dt>Author</dt><dd>{evidence.author ?? "Unknown"}</dd></div>
            <div><dt>Source</dt><dd>{searchGrounded ? "OpenAI web search report" : evidence.sourceLabel ?? "Manual submission"}</dd></div>
            <div><dt>Original SHA-256</dt><dd><code>{evidence.originalHash}</code></dd></div>
            <div><dt>Normalized SHA-256</dt><dd><code>{evidence.normalizedHash}</code></dd></div>
            <div><dt>Previous version</dt><dd>{evidence.previousEvidenceId ? <Link className="text-link" href={`/competitive-intelligence/evidence/${evidence.previousEvidenceId}`}>{evidence.previousEvidenceId}</Link> : "First version"}</dd></div>
            <div><dt>Duplicate of</dt><dd>{evidence.duplicateOfId ? <Link className="text-link" href={`/competitive-intelligence/evidence/${evidence.duplicateOfId}`}>{evidence.duplicateOfId}</Link> : "Unique hash"}</dd></div>
            {evidence.archiveProvenance ? <>
              <div><dt>Archive source</dt><dd><a className="text-link" href={evidence.archiveProvenance.snapshotUrl} target="_blank" rel="noreferrer">{evidence.archiveProvenance.archiveHost} ↗</a></dd></div>
              <div><dt>Original target</dt><dd>{evidence.archiveProvenance.originalTargetUrl}</dd></div>
              <div><dt>Snapshot date</dt><dd>{formatCiDate(evidence.archiveProvenance.snapshotAt)}</dd></div>
              <div><dt>Recovery initiated by</dt><dd>{evidence.archiveProvenance.initiatedBy}</dd></div>
            </> : null}
            {evidence.aliases.length ? <div><dt>Requested URL aliases</dt><dd>{evidence.aliases.map((alias) => <code key={`${alias.requestedUrl}-${alias.scanId}`}>{alias.requestedUrl} → {alias.finalUrl}</code>)}</dd></div> : null}
          </dl>
        </Section>
      </div>
      <Section title="Controlled classification" description="Corrections add a new classification state without changing the evidence.">
        <ClassificationForm evidenceId={evidence.id} selectedLabels={evidence.categories} />
      </Section>
      <div className="ci-two-column ci-two-column--wide">
        <Section title="Processing history" description="Each run is independently retryable.">
          <div className="ci-history-list">
            {evidence.stages.length ? evidence.stages.map((run) => (
              <div key={run.id}>
                <span className={run.status === "completed" ? "status-dot" : "status-dot status-dot-warning"} />
                <div><strong>{run.status.replaceAll("_", " ")}</strong><p>{run.pipelineVersion ?? "Pipeline"} · {formatCiDate(run.startedAt)}</p><code>{JSON.stringify(run.stages)}</code></div>
              </div>
            )) : <div className="empty-state"><strong>Not processed</strong></div>}
          </div>
        </Section>
        <Section title="Annotations" description="Human context is stored separately from the source.">
          <div className="ci-annotation-list">
            {annotations.map((annotation) => <div key={annotation.id}><p>{annotation.body}</p><time>{formatCiDate(annotation.createdAt)}</time></div>)}
          </div>
          <AnnotationForm entityType="evidence" entityId={evidence.id} />
        </Section>
      </div>
      <Section
        title="Propose profile update"
        description="Explicit, evidence-backed AI proposal. This is separate from passive annotations and always requires human review."
        className="ci-capture-panel"
      >
        <div id="profile-proposal">
          {searchGrounded
            ? <div className="empty-state"><strong>Secondary report</strong><p>Profile changes derived from this report are created only by the linked company scan and remain subject to scan review.</p></div>
            : evidence.companyStatus === "archived"
            ? <div className="empty-state"><strong>Archived company is read-only</strong><p>Restore the company before starting a profile proposal.</p></div>
            : <EvidenceProfileProposalForm evidenceId={evidence.id} annotations={annotations} costAdvice={proposalCostAdvice} />}
        </div>
      </Section>
      <Section title="Escaped original" description="Stored original shown as inert text. Scripts and markup are never executed.">
        <details className="raw-details">
          <summary>View original source text</summary>
          <pre>{evidence.originalContent}</pre>
        </details>
      </Section>
    </div>
  );
}
