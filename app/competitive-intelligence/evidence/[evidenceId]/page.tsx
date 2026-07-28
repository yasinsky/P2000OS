import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AnnotationForm,
  ApiActionButton,
  ClassificationForm,
} from "../../../../components/competitive-intelligence-actions";
import { formatCiDate } from "../../../../components/competitive-intelligence-ui";
import { Badge, Section } from "../../../../components/ui";
import { getCiRepository } from "../../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Evidence detail · Competitive Intelligence" };
export const dynamic = "force-dynamic";

export default async function EvidenceDetailPage({ params }: { params: Promise<{ evidenceId: string }> }) {
  const { evidenceId } = await params;
  const repository = getCiRepository();
  const evidence = await repository.getEvidence(evidenceId);
  if (!evidence) notFound();
  const annotations = await repository.listAnnotations("evidence", evidenceId);
  return (
    <div className="page-stack ci-page">
      <div className="back-row"><Link href="/competitive-intelligence/evidence">← Evidence library</Link></div>
      <div className="detail-heading">
        <div>
          <div className="badge-row">
            <Badge tone="info">{evidence.companyName}</Badge>
            <Badge tone={evidence.processingStatus === "completed" ? "positive" : evidence.processingStatus === "unresolved" ? "warning" : "neutral"}>{evidence.processingStatus.replaceAll("_", " ")}</Badge>
            {evidence.duplicateOfId ? <Badge tone="neutral">Exact duplicate linked</Badge> : null}
          </div>
          <h1>{evidence.title}</h1>
          <p>Immutable evidence {evidence.id} · version {evidence.versionNumber}</p>
        </div>
        <ApiActionButton
          endpoint={`/api/v1/competitive-intelligence/evidence/${evidence.id}/process`}
          pendingLabel="Analyzing…"
          success="Evidence processing finished."
          className="button primary"
        >
          {evidence.processingStatus === "unresolved" ? "Retry AI analysis" : "Run AI analysis"}
        </ApiActionButton>
      </div>
      <div className="ci-evidence-meta">
        <div><span>Published</span><strong>{formatCiDate(evidence.publishedAt)}</strong></div>
        <div><span>Retrieved</span><strong>{formatCiDate(evidence.retrievedAt)}</strong></div>
        <div><span>Media type</span><strong>{evidence.mediaType}</strong></div>
        <div><span>Language</span><strong>{evidence.language ?? "Unknown"}</strong></div>
      </div>
      <div className="ci-two-column ci-two-column--wide">
        <Section title="Normalized readable text" description="Deterministic derivative used for search and analysis.">
          <pre className="ci-evidence-text">{evidence.normalizedContent}</pre>
        </Section>
        <Section title="Provenance and integrity">
          <dl className="detail-list ci-detail-single">
            <div><dt>Original URL</dt><dd>{evidence.originalUrl ? <a className="text-link" href={evidence.originalUrl} target="_blank" rel="noreferrer">{evidence.originalUrl} ↗</a> : "User-submitted text"}</dd></div>
            <div><dt>Canonical URL</dt><dd>{evidence.canonicalUrl ?? "Not available"}</dd></div>
            <div><dt>Author</dt><dd>{evidence.author ?? "Unknown"}</dd></div>
            <div><dt>Source</dt><dd>{evidence.sourceLabel ?? "Manual submission"}</dd></div>
            <div><dt>Original SHA-256</dt><dd><code>{evidence.originalHash}</code></dd></div>
            <div><dt>Normalized SHA-256</dt><dd><code>{evidence.normalizedHash}</code></dd></div>
            <div><dt>Previous version</dt><dd>{evidence.previousEvidenceId ? <Link className="text-link" href={`/competitive-intelligence/evidence/${evidence.previousEvidenceId}`}>{evidence.previousEvidenceId}</Link> : "First version"}</dd></div>
            <div><dt>Duplicate of</dt><dd>{evidence.duplicateOfId ? <Link className="text-link" href={`/competitive-intelligence/evidence/${evidence.duplicateOfId}`}>{evidence.duplicateOfId}</Link> : "Unique hash"}</dd></div>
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
      <Section title="Escaped original" description="Stored original shown as inert text. Scripts and markup are never executed.">
        <details className="raw-details">
          <summary>View original source text</summary>
          <pre>{evidence.originalContent}</pre>
        </details>
      </Section>
    </div>
  );
}

