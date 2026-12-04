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
import { explainProblem, stalledWorkHint } from "../../../../../lib/problem-hints";
import { looksLikeErrorPage } from "../../../../../lib/competitive-intelligence/capture-quality";
import { readArrival } from "../../../../../lib/competitive-intelligence/evidence-link";
import { workspaceDb } from "../../../../../lib/workspace/server";
import { PageCardPanel } from "../../../../../components/rail/page-card-panel";
import { LinkedDocumentsPanel } from "../../../../../components/rail/linked-documents-panel";
import { getPersonaRepository } from "../../../../../lib/personas/server";
import { proposalsFromEvidence } from "../../../../../lib/personas/signal-prefill";
import { D1PageCardRepository } from "../../../../../lib/competitive-intelligence/page-card-repository";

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
  // Where persona proposals made from this evidence stand; a missing persona store only hides the list.
  const personaProposals = proposalsFromEvidence(await getPersonaRepository().listMentioning(JSON.stringify(`market:${evidenceId}`)).catch(() => []), evidenceId);
  const unresolvedReason = evidence.processingStatus === "unresolved"
    ? await repository.getLatestUnresolvedReason(evidenceId).catch(() => null)
    : null;
  const unresolvedHint = unresolvedReason ? explainProblem({ message: unresolvedReason }) : null;
  // A known cause names its own fix; the key link is only the fallback when the reason is unknown.
  const unresolvedShown = unresolvedHint ?? (unresolvedReason ? { message: unresolvedReason, fix: { label: "Check models & routing", href: "/settings?tab=models" } } : stalledWorkHint("analysis"));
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
  const pageCard = await new D1PageCardRepository(workspaceDb()).forEvidence(evidenceId).catch(() => null);
  const priorRule = CI_STAGE_PRIOR_RULES.find((rule) => rule.id === stage?.priorRule);
  const productScope = isGovernance ? scope : evidence.companyId;
  const productSelection = productScope ? `&scope=${encodeURIComponent(productScope)}` : "";
  const productHref = (product: { type: string; id: string }) => {
    if (product.type === "signal") return `/exploration?tab=signals&signal=${encodeURIComponent(product.id)}${productSelection}&market=1#signal-${product.id}`;
    if (product.type === "event") return `/context?tab=timeline&event=${encodeURIComponent(product.id)}${productSelection}&market=1`;
    if (product.type === "dossier") return `/competitive-intelligence/companies/${evidence.companyId}?tab=dossier`;
    return `/competitive-intelligence/companies/${evidence.companyId}`;
  };
  const errorPageReason = looksLikeErrorPage({ title: evidence.title, text: evidence.normalizedContent, labels: await repository.evidenceLabels(evidenceId).catch(() => []) });
  const arrival = readArrival(query);
  const passage = arrival?.excerpt && evidence.normalizedContent.includes(arrival.excerpt) ? arrival.excerpt : null;
  const textParts = passage ? evidence.normalizedContent.split(passage) : null;
  const producedCounts = products.reduce<Record<string, number>>((counts, product) => ({ ...counts, [product.type]: (counts[product.type] ?? 0) + 1 }), {});
  const producedSummary = Object.entries(producedCounts).map(([type, count]) => `${count} ${type.replaceAll("_", " ")}${count === 1 ? "" : "s"}`).join(", ");
  const backHref = arrival?.from === "knowledge" ? `/competitive-intelligence/companies/${evidence.companyId}#company-knowledge`
    : arrival?.from === "review" ? `/competitive-intelligence/companies/${evidence.companyId}#profile-review` : null;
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
        actions={evidence.companyStatus !== "archived" && !errorPageReason ? <ApiActionButton
          endpoint={`/api/v1/competitive-intelligence/evidence/${evidence.id}/process`}
          pendingLabel="Analyzing… (up to a minute)"
          success="Evidence processing finished."
          className="button primary"
          stoppable
        >
          {evidence.processingStatus === "unresolved" ? "Retry AI analysis" : "Run AI analysis"}
        </ApiActionButton> : null}
      />
      {errorPageReason && evidence.companyStatus !== "archived" ? (
        <aside className="ci-arrival" role="alert" aria-label="This looks like an error page">
          <div>
            <span className="ci-eyebrow">Looks like an error page</span>
            <p>{errorPageReason} It is kept out of AI analysis, Statements and Ask until you say it is real content.</p>
            <ApiActionButton endpoint={`/api/v1/competitive-intelligence/evidence/${evidence.id}/mark-usable`} pendingLabel="Saving…" success="Marked as usable." className="button secondary">Mark as usable</ApiActionButton>
          </div>
        </aside>
      ) : null}
      {evidence.processingStatus === "unresolved" ? (
        <aside className="ci-arrival" role="alert" aria-label="Why analysis did not finish">
          <div>
            <span className="ci-eyebrow">Why AI analysis did not finish</span>
            <p>{unresolvedShown.message}</p>
            <p className="ci-form-help">The stored evidence is safe. Analysis takes up to a minute; stay on the page until it reports back.</p>
            {unresolvedShown.fix ? <Link prefetch={false} className="button secondary" href={unresolvedShown.fix.href}>{unresolvedShown.fix.label} →</Link> : null}
          </div>
        </aside>
      ) : null}
      {arrival ? (
        <aside className="ci-arrival" aria-label="Why you are here">
          <div>
            <span className="ci-eyebrow">{arrival.from === "knowledge" ? "You came from Company knowledge" : "You came from the review queue"}</span>
            <p>
              {arrival.from === "knowledge" ? "This is the stored document behind the fact:" : "This is the stored document behind the suggestion:"}{" "}
              <strong>{arrival.claim || "the item you opened"}</strong>
            </p>
            <p className="ci-form-help">
              {passage ? "The passage it quotes is highlighted in the text below. Read it in context and decide whether it really supports the claim."
                : arrival.excerpt ? "The quoted passage was not found word for word in the normalized text; check the original text at the bottom of the page." : "Read the text below and check that it supports the claim."}
            </p>
            {arrival.excerpt ? <blockquote className="ci-arrival-quote">“{arrival.excerpt}”</blockquote> : null}
          </div>
          {backHref ? <Link prefetch={false} className="button secondary" href={backHref}>← Back to {arrival.from === "knowledge" ? "Company knowledge" : "the review queue"}</Link> : null}
        </aside>
      ) : null}
      <section className="ci-guide" aria-label="Start here">
        <div>
          <h2>What this is</h2>
          <p><strong>{evidence.title}</strong></p>
          <p>A stored copy of a {searchGrounded ? "search-grounded report" : evidence.originalUrl ? "public page" : "document"} about {evidence.companyName}, retrieved {formatCiDate(evidence.retrievedAt)}. It is never edited; corrections are added next to it.</p>
          {typeof evidence.metadata.route_note === "string" ? <p><strong>{evidence.metadata.capture_route === "search_snippets" ? "Snippet only." : "Feed only."}</strong> {evidence.metadata.route_note}</p> : null}
        </div>
        <div>
          <h2>What it has produced</h2>
          <p>{producedSummary ? <>{producedSummary}. <a className="text-link" href="#processed">See the list</a></> : "Nothing yet. Run the AI analysis to extract signals, events and statements from it."}</p>
          <p className="ci-form-help">Status: {evidence.processingStatus.replaceAll("_", " ")}.</p>
        </div>
        <div>
          <h2>What you can do</h2>
          <ol>
            <li><a className="text-link" href="#read">Read and verify the text</a></li>
            <li><a className="text-link" href="#tag">Tag it so the right team finds it</a></li>
            <li><a className="text-link" href="#use">Use it: update a persona or profile</a></li>
          </ol>
        </div>
      </section>
      <div className="ci-evidence-meta">
        <div><span>Published</span><strong>{formatCiDate(evidence.publishedAt)}</strong></div>
        <div><span>Retrieved</span><strong>{formatCiDate(evidence.retrievedAt)}</strong></div>
        <div><span>Media type</span><strong>{evidence.mediaType}</strong></div>
        <div><span>Language</span><strong>{evidence.language ?? "Unknown"}</strong></div>
      </div>
      {pageCard?.card ? <PageCardPanel saved={pageCard} /> : null}
      <div className="mb-4"><LinkedDocumentsPanel evidenceId={evidence.id} /></div>
      {isGovernance ? <RegulatoryKnowledgeLinks evidenceId={evidence.id} companyId={evidence.companyId} connections={connections} scope={scope} /> : null}
      <div className="ci-two-column ci-two-column--wide">
        <div id="read" className="scroll-mt-20">
        <Section title="1 · Read the text" description="Readable version used for search and analysis. The untouched original is at the bottom of the page.">
          <pre className="ci-evidence-text">{textParts ? <>{textParts[0]}<mark id="cited-passage">{passage}</mark>{textParts.slice(1).join(passage ?? "")}</> : evidence.normalizedContent}</pre>
        </Section>
        </div>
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
      <div id="tag" className="scroll-mt-20">
      <Section title="2 · Tag it" description="Tags decide who finds this evidence and which views it feeds. Pick what it is about; the table shows who it matters to and what it affects.">
        <ClassificationForm evidenceId={evidence.id} selectedLabels={evidence.categories} showRegulatory={isGovernance} />
      </Section>
      </div>
      {isGovernance ? null : (
        <Section
          title="Buying stage (optional)"
          description="Which stage of a buyer's decision this content speaks to. It shows which stages competitors cover and where gaps are. Not a persona or buyer-committee mapping."
        >
          <details className="ci-stage-details">
          <summary>{stage?.currentSlug ? <>Stage used: <StageBadge slug={stage.currentSlug} /> · review or correct</> : "No stage recorded · review or correct"}</summary>
          <p className="ci-form-help">A page-address rule sets a prior and the AI result is stored next to it. Corrections change the stage classification only, never the evidence.</p>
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
          </details>
        </Section>
      )}
      {products.length ? (
        <div id="processed" className="scroll-mt-20">
        <Section title="Already produced from this evidence" description="Open an item to see how it uses this text. The evidence itself is unchanged.">
          <ul className="ci-history-list">
            {products.map((product) => (
              <li key={`${product.type}-${product.id}`}>
                <Link prefetch={false} className="text-link" href={productHref(product)}>{product.type.replaceAll("_", " ")} · {product.id.slice(0, 8)}</Link> · {formatCiDate(product.createdAt)}
              </li>
            ))}
          </ul>
        </Section>
        </div>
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
        <Section title="Notes" description="A note stays on this evidence as your own context. It does not change any persona, signal or profile, and it is not used to train the model. To change what a persona knows, propose an update below.">
          <div className="ci-annotation-list">
            {annotations.map((annotation) => <div key={annotation.id}><p>{annotation.body}</p><time>{formatCiDate(annotation.createdAt)}</time></div>)}
          </div>
          <AnnotationForm entityType="evidence" entityId={evidence.id} />
        </Section>
      </div>
      <div id="use" className="scroll-mt-20">
      <Card className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-base font-medium text-ink">3 · Use it: update a buyer persona</p>
          <p className="mt-1 text-sm text-ink-muted">Propose a source-backed addition to a persona (what the buyer cares about, objections, vocabulary). You review the proposal before any persona changes.</p>
          {personaProposals.length ? (
            <ul aria-label="Persona updates proposed from this evidence" className="mt-3 space-y-2 text-sm">
              {personaProposals.map((item) => (
                <li key={item.proposalId}>
                  <Pill tone={item.status === "pending" ? "warning" : item.status === "accepted" ? "success" : "neutral"}>{item.status === "pending" ? "Waiting for review" : item.status === "accepted" ? "Accepted" : "Rejected"}</Pill>{" "}
                  “{item.title}” for <Link prefetch={false} className="text-brand-ink underline" href={`/personas/${encodeURIComponent(item.personaId)}${item.status === "pending" ? "?queue=decisions#persona-decisions" : ""}`}>{item.personaTitle}</Link>
                  <span className="block text-xs text-ink-muted">{item.effect}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <ButtonLink href={`/competitive-intelligence/personas?evidence=${encodeURIComponent(evidence.id)}`}>Update a persona ↗</ButtonLink>
      </Card>
      <Section
        title="Or propose a company profile update"
        description="Ask AI to suggest changes to the company profile from this evidence. It is separate from notes and always needs your review."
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
