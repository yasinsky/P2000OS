import type { Metadata } from "next";
import { WorkingContextLink as Link } from "../../../../../components/rail/working-context-link";
import { notFound } from "next/navigation";
import {
  AnnotationForm,
  ApiActionButton,
  ClassificationForm,
} from "../../../../../components/competitive-intelligence-actions";
import { formatCiDate } from "../../../../../components/competitive-intelligence-ui";
import { EvidenceProfileProposalForm } from "../../../../../components/competitive-intelligence-recovery-actions";
import { Section } from "../../../../../components/ui";
import { ButtonLink, Card, DetailHeader, Pill } from "../../../../../components/rail/primitives";
import { getCiRepository } from "../../../../../lib/competitive-intelligence/repository";
import { StageBadge } from "../../../../../components/rail/stage-badge";
import { StageCorrectionForm } from "../../../../../components/rail/stage-correction";
import { CI_STAGE_PRIOR_RULES } from "../../../../../lib/competitive-intelligence/stage-prior";
import { loadRegulatoryConnections, type RegulatoryConnections } from "../../../../../lib/competitive-intelligence/regulatory-connections";
import { getEventRepository } from "../../../../../lib/competitive-intelligence/events-repository";
import { RegulatoryKnowledgeLinks } from "../../../../../components/rail/regulatory-knowledge-links";
import { logFailure } from "../../../../../lib/monitoring";

export const metadata: Metadata = { title: "Evidence detail · Market dossier" };
export const dynamic = "force-dynamic";

export default async function EvidenceDetailPage({ params, searchParams }: { params: Promise<{ evidenceId: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { evidenceId } = await params;
  const query = await searchParams;
  const scope = Array.isArray(query?.scope) ? query.scope[0] : query?.scope;
  const repository = getCiRepository();
  const evidence = await repository.getEvidence(evidenceId);
  if (!evidence) notFound();
  const annotations = await repository.listAnnotations("evidence", evidenceId);
  const isGovernance = evidence.companyCategory === "industry_governance";
  let connections: RegulatoryConnections | null = null;
  if (isGovernance) {
    try { connections = await loadRegulatoryConnections(repository, getEventRepository(), evidence.companyId, evidence.id); }
    catch (error) { logFailure("page", "evidence.regulatory_connections", error); }
  }
  const [stage, products] = await Promise.all([
    isGovernance ? null : repository.signals.getEvidenceStageView(evidenceId).catch(() => null),
    repository.listEvidenceProducts(evidenceId).catch(() => []),
  ]);
  const priorRule = CI_STAGE_PRIOR_RULES.find((rule) => rule.id === stage?.priorRule);
  const productScope = isGovernance ? scope : evidence.companyId;
  const productSelection = productScope ? `&scope=${encodeURIComponent(productScope)}` : "";
  const productHref = (product: { type: string; id: string }) => {
    if (product.type === "signal") return `/exploration?tab=signals&signal=${encodeURIComponent(product.id)}${productSelection}&market=1#signal-${product.id}`;
    if (product.type === "event") return `/context?tab=timeline&event=${encodeURIComponent(product.id)}${productSelection}&market=1`;
    if (product.type === "dossier") return `/competitive-intelligence/companies/${evidence.companyId}?tab=dossier`;
    return `/competitive-intelligence/companies/${evidence.companyId}`;
  };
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
      <DetailHeader
        back={{ href: "/exploration?tab=evidence", label: "Evidence library" }}
        badges={<>
          <Pill tone="info">{evidence.companyName}</Pill>
          <Pill tone={evidence.processingStatus === "completed" ? "success" : evidence.processingStatus === "unresolved" ? "warning" : "neutral"}>{evidence.processingStatus.replaceAll("_", " ")}</Pill>
          {evidence.duplicateOfId ? <Pill>Exact duplicate linked</Pill> : null}
          {evidence.companyStatus === "archived" ? <Pill>Archived · read-only</Pill> : null}
          {evidence.reviewedAt ? <Pill tone="info">Reviewed</Pill> : null}
          {evidence.profileLinkedAt ? <Pill tone="success">Profile-linked</Pill> : null}
          {searchGrounded ? <Pill tone="warning">Secondary · search-grounded</Pill> : null}
        </>}
        title={evidence.title}
        description={`Immutable evidence ${evidence.id} · version ${evidence.versionNumber}`}
        actions={evidence.companyStatus !== "archived" && !searchGrounded ? <ApiActionButton
          endpoint={`/api/v1/competitive-intelligence/evidence/${evidence.id}/process`}
          pendingLabel="Analyzing…"
          success="Evidence processing finished."
          className="button primary"
        >
          {evidence.processingStatus === "unresolved" ? "Retry AI analysis" : "Run AI analysis"}
        </ApiActionButton> : null}
      />
      <div className="ci-evidence-meta">
        <div><span>Published</span><strong>{formatCiDate(evidence.publishedAt)}</strong></div>
        <div><span>Retrieved</span><strong>{formatCiDate(evidence.retrievedAt)}</strong></div>
        <div><span>Media type</span><strong>{evidence.mediaType}</strong></div>
        <div><span>Language</span><strong>{evidence.language ?? "Unknown"}</strong></div>
      </div>
      {isGovernance ? <RegulatoryKnowledgeLinks evidenceId={evidence.id} companyId={evidence.companyId} connections={connections} scope={scope} /> : null}
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-ink">Connect this evidence to a buyer</p>
          <p className="mt-0.5 text-xs text-ink-muted">Propose a source-backed update to shared persona knowledge.</p>
        </div>
        <ButtonLink href={`/competitive-intelligence/personas?evidence=${encodeURIComponent(evidence.id)}`}>Update a persona ↗</ButtonLink>
      </Card>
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
            <div><dt>Previous version</dt><dd>{evidence.previousEvidenceId ? <Link prefetch={false} className="text-link" href={`/competitive-intelligence/evidence/${evidence.previousEvidenceId}`}>{evidence.previousEvidenceId}</Link> : "First version"}</dd></div>
            <div><dt>Duplicate of</dt><dd>{evidence.duplicateOfId ? <Link prefetch={false} className="text-link" href={`/competitive-intelligence/evidence/${evidence.duplicateOfId}`}>{evidence.duplicateOfId}</Link> : "Unique hash"}</dd></div>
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
      {isGovernance ? null : (
        <Section
          title="Content targeting stage"
          description="Which buying stage this content addresses, not a buyer committee journey mapping or persona relation. A deterministic page-address/title rule sets a prior; the AI result is stored next to it. Corrections change the content classification only, never the evidence or persona journey."
        >
          <dl className="detail-list ci-detail-single">
            <div>
              <dt>Deterministic prior</dt>
              <dd>
                {stage?.priorSlug ? <><StageBadge slug={stage.priorSlug} muted /> rule {stage.priorRule}{priorRule ? ` · ${priorRule.description}` : ""} · {Math.round((stage.priorConfidence ?? 0) * 100)}%</> : "No stage rule matched this page, so no prior was recorded."}
              </dd>
            </div>
            <div>
              <dt>AI result</dt>
              <dd>
                {stage?.aiSlug ? <><StageBadge slug={stage.aiSlug} muted /> {Math.round((stage.aiConfidence ?? 0) * 100)}%{stage.aiExcerpt ? <> · “{stage.aiExcerpt}”</> : null}</> : evidence.processingStatus === "unresolved" ? "Not available: AI analysis is unresolved. Retry it to add an AI stage." : "No AI stage yet, or the model found no single stage."}
              </dd>
            </div>
            <div>
              <dt>Stage used</dt>
              <dd>
                {stage?.currentSlug ? <><StageBadge slug={stage.currentSlug} /> {Math.round((stage.currentConfidence ?? 0) * 100)}% {stage.corrected ? "· corrected by a person" : stage.agreement === "disagree" ? "· prior and AI disagree, confidence lowered" : stage.agreement === "agree" ? "· prior and AI agree" : stage.agreement === "prior_only" ? "· from the prior alone" : ""}</> : "No stage recorded."}
              </dd>
            </div>
          </dl>
          {evidence.companyStatus === "archived" ? null : <StageCorrectionForm evidenceId={evidence.id} currentSlug={stage?.currentSlug ?? null} />}
        </Section>
      )}
      {products.length ? (
        <Section title="Processed" description="What this evidence has already produced. The evidence itself is unchanged.">
          <ul className="ci-history-list">
            {products.map((product) => (
              <li key={`${product.type}-${product.id}`}>
                <Link prefetch={false} className="text-link" href={productHref(product)}>{product.type.replaceAll("_", " ")} {product.id}</Link> · {formatCiDate(product.createdAt)}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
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
            : <EvidenceProfileProposalForm evidenceId={evidence.id} annotations={annotations} />}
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
