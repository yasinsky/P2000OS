import type { Metadata } from "next";
import { WorkingContextLink as Link } from "../../../../../components/rail/working-context-link";
import { notFound } from "next/navigation";
import {
  AnnotationForm,
  ApiActionButton,
  InsightFeedbackForm,
} from "../../../../../components/competitive-intelligence-actions";
import { ScoreBreakdown, formatCiDate } from "../../../../../components/competitive-intelligence-ui";
import { Badge, Section } from "../../../../../components/ui";
import { DetailHeader, Pill } from "../../../../../components/rail/primitives";
import { getCiRepository } from "../../../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Insight detail · Market dossier" };
export const revalidate = 30;

function List({ items, empty = "None recorded" }: { items: string[]; empty?: string }) {
  return items.length ? <ul className="ci-bullet-list">{items.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="muted">{empty}</p>;
}

export default async function InsightDetailPage({ params }: { params: Promise<{ insightId: string }> }) {
  const { insightId } = await params;
  const repository = getCiRepository();
  const insight = await repository.getInsight(insightId);
  if (!insight) notFound();
  const governance = insight.companyCategory === "industry_governance" || Boolean(insight.complianceType);
  const annotations = await repository.listAnnotations("insight", insightId);
  return (
    <div className="page-stack ci-page">
      <DetailHeader
        back={{ href: "/context", label: "Context" }}
        badges={<><Pill tone="info">{insight.companyName}</Pill><Pill tone="success">{insight.status}</Pill></>}
        title={insight.title}
        description={insight.summary}
        actions={<div className="ci-hero-score"><strong>{insight.finalScore}</strong><span>out of 100</span><small>Policy {insight.rankingPolicyVersion}</small></div>}
      />
      <div className="ci-two-column ci-two-column--wide">
        <Section title="Why this matters" description="Concise evidence-grounded rationale, not hidden reasoning.">
          <p className="ci-lead-copy">{insight.rationale}</p>
          <h3 className="ci-subheading">{governance ? "Compliance implications" : "Strategic implications"}</h3>
          <List items={insight.implications} />
          <h3 className="ci-subheading">Recommended follow-up</h3>
          <List items={insight.recommendedActions} />
        </Section>
        <Section title="Transparent score" description="Versioned deterministic weights">
          <ScoreBreakdown insight={insight} />
        </Section>
      </div>
      <Section title="Supporting evidence" description={`${insight.evidence.length} linked evidence reference${insight.evidence.length === 1 ? "" : "s"}`}>
        <div className="ci-evidence-links">
          {insight.evidence.map((evidence) => (
            <article key={`${evidence.id}-${evidence.claim}`}>
              <div><Badge tone="neutral">Evidence</Badge><span>{formatCiDate(evidence.publishedAt ?? evidence.retrievedAt)}</span></div>
              <h3><Link prefetch={false} href={`/competitive-intelligence/evidence/${evidence.id}`}>{evidence.title}</Link></h3>
              <blockquote>“{evidence.excerpt}”</blockquote>
              <p>{evidence.claim}</p>
              <div className="ci-evidence-actions"><Link prefetch={false} className="text-link" href={`/competitive-intelligence/evidence/${evidence.id}`}>Inspect stored evidence →</Link>{evidence.originalUrl ? <a className="text-link" href={evidence.originalUrl} target="_blank" rel="noreferrer">Open original ↗</a> : null}</div>
            </article>
          ))}
        </div>
      </Section>
      <div className="ci-three-column">
        <Section title="Verified facts"><div className="ci-fact-list">{insight.facts.map((fact) => <div key={fact.statement}><strong>{fact.statement}</strong><p>{fact.excerpt}</p></div>)}</div></Section>
        <Section title="Observations"><List items={insight.observations} /></Section>
        <Section title="Assumptions"><List items={insight.assumptions} empty="No assumptions declared" /></Section>
        <Section title="Risks"><List items={insight.risks} /></Section>
        {governance ? (
          <Section title="Compliance details">
            <dl className="detail-list">
              <div><dt>Type</dt><dd>{insight.complianceType ?? "Not stated"}</dd></div>
              <div><dt>Effective date</dt><dd>{insight.effectiveDate ?? "Not stated"}</dd></div>
              <div><dt>Jurisdiction</dt><dd>{insight.jurisdiction ?? "Not stated"}</dd></div>
              <div><dt>Applicability</dt><dd>{insight.applicability ?? "Not stated"}</dd></div>
              {insight.detectedLanguage ? <div><dt>Source language</dt><dd>{insight.detectedLanguage} (analyzed and reported in English)</dd></div> : null}
            </dl>
          </Section>
        ) : (
          <Section title="Opportunities"><List items={insight.opportunities} /></Section>
        )}
        <Section title="Categories"><div className="ci-tag-row">{insight.categories.map((category) => <span key={category}>{category.replaceAll("-", " ")}</span>)}</div></Section>
      </div>
      <Section title="Generation provenance">
        <dl className="detail-list">
          <div><dt>Generated</dt><dd>{formatCiDate(insight.generatedAt)}</dd></div>
          <div><dt>AI task</dt><dd><code>{insight.taskId ?? "Not available"}</code></dd></div>
          <div><dt>Provider / model</dt><dd>{insight.providerId && insight.modelId ? `${insight.providerId} / ${insight.modelId}` : "Unresolved"}</dd></div>
          <div><dt>Router policy</dt><dd>{insight.policyVersion ?? "Not available"}</dd></div>
          <div><dt>Analysis version</dt><dd>{insight.version}</dd></div>
          <div><dt>Insight ID</dt><dd><code>{insight.id}</code></dd></div>
        </dl>
      </Section>
      <div className="ci-two-column ci-two-column--wide">
        <Section title="Feedback" description="Influences future routing conservatively and never changes evidence.">
          <InsightFeedbackForm insightId={insight.id} />
          <div className="ci-inline-danger">
            <ApiActionButton endpoint={`/api/v1/competitive-intelligence/insights/${insight.id}/status`} body={{ status: "dismissed" }} success="Insight dismissed.">Dismiss insight</ApiActionButton>
          </div>
        </Section>
        <Section title="Annotations">
          <div className="ci-annotation-list">
            {annotations.map((annotation) => <div key={annotation.id}><p>{annotation.body}</p><time>{formatCiDate(annotation.createdAt)}</time></div>)}
          </div>
          <AnnotationForm entityType="insight" entityId={insight.id} />
        </Section>
      </div>
    </div>
  );
}
