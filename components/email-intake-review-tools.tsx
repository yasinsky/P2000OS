"use client";

import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useRef,
  useState,
} from "react";
import type {
  EmailIntakeAnalysis,
  EmailIntakeBodyComment,
  EmailIntakeChatMessage,
  EmailIntakeNoteEntry,
  EmailIntakeSenderPattern,
} from "../lib/email-intake/types";
import { formatEmailTimestamp } from "../lib/email-intake/date-format";
import { Badge, Section } from "./ui";
import type { AiActionCostAdvice } from "../lib/ai-routing/quota-advisor";
import { AiActionCostHint } from "./ai-quota-advisor";

type CommentDraft = {
  quotedText: string;
  startOffset: number;
  endOffset: number;
  commentText: string;
};

type ArtifactView = "accessible_text" | "safe_record" | "delivery_record";

type ArtifactPreview = {
  status: "idle" | "loading" | "processing" | "failed" | "completed";
  url: string | null;
  message: string | null;
};

const EMPTY_ARTIFACT_PREVIEW: ArtifactPreview = {
  status: "idle",
  url: null,
  message: null,
};

async function fetchJson<T>(url: string, init: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? "The request could not be completed.");
  return result;
}

function shortDate(value: string) {
  return formatEmailTimestamp(value);
}

function confidenceLabel(value: number) {
  if (value >= .85) return "High confidence";
  if (value >= .65) return "Moderate confidence";
  return "Low confidence";
}

function CompetitiveIntelligenceAnalysis({ analyses }: { analyses: EmailIntakeAnalysis[] }) {
  const latestCompleted = analyses.find((analysis) => analysis.status === "completed" && analysis.output);
  const latestAttempt = analyses[0];
  const output = latestCompleted?.output;
  if (!output) {
    return (
      <Section title="Competitive intelligence" description="Evidence extraction, business interpretation, and change tracking">
        {latestAttempt?.status === "unresolved" ? <div className="email-review-state"><Badge tone="warning">Latest analysis unresolved</Badge><p>{latestAttempt.unresolvedReason}</p></div> : null}
        <div className="empty-state"><strong>No completed intelligence analysis</strong><p>Save your review, then explicitly run competitive analysis.</p></div>
      </Section>
    );
  }
  const evidenceByType = (types: string[]) => output.evidenceObjects.filter((item) => types.includes(item.evidenceType));
  const evidenceSection = (title: string, types: string[]) => {
    const items = evidenceByType(types);
    return (
      <div className="email-ci-subsection">
        <h3>{title}<span>{items.length}</span></h3>
        {items.length ? <div className="email-ci-evidence-grid">{items.map((item, index) => <article key={`${item.evidenceType}-${item.normalizedTitle}-${index}`}><div><Badge tone={item.claimNature === "explicit" ? "positive" : "info"}>{item.claimNature}</Badge><span>{Math.round(item.confidence * 100)}%</span></div><h4>{item.normalizedTitle}</h4><p>{item.description}</p><blockquote>{item.supportingQuote}</blockquote><div className="email-ci-tags">{item.semanticTags.map((tag) => <span key={tag}>{tag}</span>)}</div></article>)}</div> : <p className="muted">No grounded evidence extracted.</p>}
      </div>
    );
  };
  const campaign = output.businessInterpretation.campaign;
  const campaignRows = [
    ["Campaign type", campaign.campaignType], ["Primary objective", campaign.primaryObjective],
    ["Secondary objective", campaign.secondaryObjective], ["Expected conversion", campaign.expectedConversion],
    ["Funnel stage", output.businessInterpretation.funnelStage], ["Marketing motion", campaign.marketingMotion],
    ["Business stage", campaign.businessStage], ["Likely KPI", output.businessInterpretation.likelyInternalKpi],
  ] as const;
  return (
    <div className="email-ci-analysis">
      <section className="email-ci-brief">
        <div className="email-ci-brief-heading"><div><span>Executive brief · v{latestCompleted.version}</span><h2>{output.executiveBrief.whatHappened}</h2></div><div className="email-ci-confidence"><strong>{Math.round(output.executiveBrief.confidence * 100)}%</strong><span>{confidenceLabel(output.executiveBrief.confidence)}</span></div></div>
        <div className="email-ci-brief-grid"><div><span>Why it matters</span><p>{output.executiveBrief.whyItMatters}</p></div><div><span>Genuinely new</span><p>{output.executiveBrief.genuinelyNew}</p></div><div><span>Strategy signal</span><p>{output.executiveBrief.strategySignal}</p></div><div><span>What to track</span><ul>{output.executiveBrief.whatToTrack.map((item) => <li key={item}>{item}</li>)}</ul></div></div>
        {output.executiveBrief.uncertainty ? <p className="email-ci-uncertainty"><strong>Uncertainty</strong>{output.executiveBrief.uncertainty}</p> : null}
      </section>

      <Section title="Campaign overview" description="Business interpretation · confidence shown per inference">
        <div className="email-ci-inference-grid">{campaignRows.map(([label, item]) => <div key={label}><span>{label}</span><strong>{item.value || "Uncertain"}</strong><small>{Math.round(item.confidence * 100)}%{item.uncertainty ? ` · ${item.uncertainty}` : ""}</small></div>)}</div>
        <div className="email-ci-strategy-grid"><div><span>Messaging strategy</span><p>{output.businessInterpretation.messagingStrategy.value || "Uncertain"}</p></div><div><span>Positioning strategy</span><p>{output.businessInterpretation.positioningStrategy.value || "Uncertain"}</p></div><div><span>Competitive narrative</span><p>{output.businessInterpretation.competitiveNarrative.value || "Uncertain"}</p></div><div><span>Expected follow-up</span><p>{campaign.expectedFollowUpSequence.value || "Uncertain"}</p></div></div>
      </Section>

      <div className="email-ci-two-column">
        <Section title="Target personas" description="Likely audience and buying-committee role">
          {output.businessInterpretation.targetPersonas.length ? <div className="email-ci-personas">{output.businessInterpretation.targetPersonas.map((persona) => <div key={`${persona.priority}-${persona.name}`}><Badge tone={persona.priority === "primary" ? "positive" : "info"}>{persona.priority}</Badge><span><strong>{persona.name}</strong><small>{persona.buyingRole || "Buying role uncertain"}</small></span><em>{Math.round(persona.confidence * 100)}%</em></div>)}</div> : <p className="muted">No persona inference cleared the evidence threshold.</p>}
        </Section>
        <Section title="What changed since last campaign" description="Narrative comparison against prior sender-domain intelligence">
          <div className="email-ci-change"><Badge tone={output.narrative.changeType === "strategic_pivot" || output.narrative.changeType === "messaging_shift" ? "warning" : "info"}>{output.narrative.changeType.replaceAll("_", " ")}</Badge><strong>{Math.round(output.narrative.confidence * 100)}% confidence</strong><p>{output.narrative.whatChanged}</p></div>
          {output.narrative.genuinelyNew.length ? <><h4 className="email-ci-minihead">New signals</h4><ul className="email-ci-list">{output.narrative.genuinelyNew.map((item) => <li key={item}>{item}</li>)}</ul></> : null}
          {output.narrative.timeline.length ? <><h4 className="email-ci-minihead">Evidence timeline</h4><div className="email-ci-timeline">{output.narrative.timeline.map((item, index) => <div key={`${item.emailId}-${index}`}><span /><div><strong>{item.theme}</strong><small>{item.date || (item.emailId === "current" ? "Current email" : item.emailId)}</small><p>{item.description}</p></div></div>)}</div></> : null}
          <p className="email-ci-related"><strong>Related previous emails</strong>{output.narrative.priorEmailIds.length ? output.narrative.priorEmailIds.join(" · ") : "First observation in this company timeline"}</p>
        </Section>
      </div>

      <Section title="Competitive insights" description={`${output.evidenceObjects.length} reusable, evidence-backed intelligence objects`}>
        {evidenceSection("Positioning", ["positioning_statement", "differentiator", "competitive_claim"])}
        {evidenceSection("Strategic themes", ["strategic_theme", "ai_messaging", "compliance_mention", "industry_focus"])}
        {evidenceSection("Pain points", ["pain_point", "customer_problem"])}
        {evidenceSection("Product signals", ["product_signal", "feature_signal", "roadmap_hint", "technology_mention"])}
        {evidenceSection("Market beliefs", ["market_belief"])}
        {evidenceSection("Partnerships & references", ["partnership", "customer_reference"])}
      </Section>

      <div className="email-ci-two-column">
        <Section title="Knowledge graph links" description="Relationships created from this email">
          <div className="email-ci-graph">{output.knowledgeGraph.edges.map((edge, index) => { const source = output.knowledgeGraph.nodes.find((node) => node.id === edge.sourceId); const target = output.knowledgeGraph.nodes.find((node) => node.id === edge.targetId); return <div key={`${edge.sourceId}-${edge.targetId}-${index}`}><span>{source?.label || edge.sourceId}</span><strong>{edge.relationship.replaceAll("_", " ")}</strong><span>{target?.label || edge.targetId}</span><em>{Math.round(edge.confidence * 100)}%</em></div>; })}</div>
        </Section>
        <Section title="Raw extraction" description="Facts only · no interpretation">
          <dl className="email-ci-raw"><div><dt>Company</dt><dd>{output.rawExtraction.company || "Uncertain"}</dd></div><div><dt>Campaign</dt><dd>{output.rawExtraction.campaignName || "Not stated"}</dd></div><div><dt>Products</dt><dd>{output.rawExtraction.products.join(", ") || "None stated"}</dd></div><div><dt>Partners</dt><dd>{output.rawExtraction.partnerCompanies.join(", ") || "None stated"}</dd></div><div><dt>Format</dt><dd>{output.rawExtraction.contentFormat || "Uncertain"}</dd></div><div><dt>Links / images / attachments</dt><dd>{output.rawExtraction.links.length} / {output.rawExtraction.images.length} / {output.rawExtraction.attachments.length}</dd></div></dl>
        </Section>
      </div>
      {analyses.length ? <details className="email-analysis-history"><summary>Analysis history ({analyses.length})</summary>{analyses.map((analysis) => <div key={analysis.id}><span>Version {analysis.version} · {shortDate(analysis.generatedAt)}</span><Badge tone={analysis.status === "completed" ? "positive" : "warning"}>{analysis.status}</Badge></div>)}</details> : null}
    </div>
  );
}

export function EmailIntakeReviewTools({
  emailId,
  subject,
  sender,
  sentDisplay,
  bodyText,
  initialNotes,
  initialComments,
  initialAnalyses,
  initialChat,
  initialSenderPatterns,
  copilotCostAdvice,
}: {
  emailId: string;
  subject: string;
  sender: string;
  sentDisplay: string;
  bodyText: string;
  initialNotes: EmailIntakeNoteEntry[];
  initialComments: EmailIntakeBodyComment[];
  initialAnalyses: EmailIntakeAnalysis[];
  initialChat: EmailIntakeChatMessage[];
  initialSenderPatterns: EmailIntakeSenderPattern[];
  copilotCostAdvice: AiActionCostAdvice | null;
}) {
  const router = useRouter();
  const bodyRef = useRef<HTMLPreElement>(null);
  const [notes, setNotes] = useState(initialNotes);
  const [comments, setComments] = useState(initialComments);
  const [analyses, setAnalyses] = useState(initialAnalyses);
  const [chat, setChat] = useState(initialChat);
  const [senderPatterns, setSenderPatterns] = useState(initialSenderPatterns);
  const [noteDraft, setNoteDraft] = useState("");
  const [commentDraft, setCommentDraft] = useState<CommentDraft | null>(null);
  const [commentEdits, setCommentEdits] = useState<Record<string, string>>({});
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [chatPending, setChatPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [artifactView, setArtifactView] = useState<ArtifactView>("accessible_text");
  const [safeRecord, setSafeRecord] = useState<ArtifactPreview>(EMPTY_ARTIFACT_PREVIEW);
  const [deliveryRecord, setDeliveryRecord] = useState<ArtifactPreview>(EMPTY_ARTIFACT_PREVIEW);

  function captureSelection() {
    const selection = window.getSelection();
    const pre = bodyRef.current;
    if (!selection || !pre || selection.rangeCount !== 1 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!pre.contains(range.startContainer) || !pre.contains(range.endContainer)) return;
    const quotedText = selection.toString();
    if (!quotedText.trim()) return;
    const prefix = range.cloneRange();
    prefix.selectNodeContents(pre);
    prefix.setEnd(range.startContainer, range.startOffset);
    const startOffset = prefix.toString().length;
    setCommentDraft({ quotedText, startOffset, endOffset: startOffset + quotedText.length, commentText: "" });
    setMessage(null);
  }

  async function persistNewComment(draft: CommentDraft) {
    const result = await fetchJson<{ comment: EmailIntakeBodyComment }>(
      `/api/v1/email-intake/emails/${emailId}/comments`,
      {
        method: "POST",
        body: JSON.stringify(draft),
      },
    );
    setComments((current) => current.some((comment) => comment.id === result.comment.id)
      ? current
      : [...current, result.comment]);
    setCommentDraft(null);
    window.getSelection()?.removeAllRanges();
    return result.comment;
  }

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!commentDraft?.commentText.trim()) return;
    setPending(true);
    setMessage(null);
    try {
      await persistNewComment(commentDraft);
      setMessage("Comment saved. It remains collapsed behind the Comments control.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The comment could not be saved.");
    } finally {
      setPending(false);
    }
  }

  async function updateComment(comment: EmailIntakeBodyComment, action: "edit" | "hide" | "show" | "delete") {
    const commentText = commentEdits[comment.id] ?? comment.commentText;
    await fetchJson<{ updated: boolean }>(
      `/api/v1/email-intake/emails/${emailId}/comments/${comment.id}`,
      { method: "PATCH", body: JSON.stringify(action === "edit" ? { action, commentText } : { action }) },
    );
    if (action === "delete") {
      setComments((current) => current.filter((item) => item.id !== comment.id));
      return;
    }
    setComments((current) => current.map((item) => item.id === comment.id
      ? { ...item, commentText, isHidden: action === "hide" ? true : action === "show" ? false : item.isHidden }
      : item));
    setCommentEdits((current) => {
      const next = { ...current };
      delete next[comment.id];
      return next;
    });
  }

  async function persistDrafts() {
    if (commentDraft?.commentText.trim()) await persistNewComment(commentDraft);
    for (const comment of comments) {
      const edited = commentEdits[comment.id];
      if (edited != null && edited.trim() && edited !== comment.commentText) {
        await updateComment(comment, "edit");
      }
    }
    if (noteDraft.trim()) {
      const result = await fetchJson<{ note: EmailIntakeNoteEntry }>(
        `/api/v1/email-intake/emails/${emailId}/notes`,
        { method: "POST", body: JSON.stringify({ noteText: noteDraft }) },
      );
      setNotes((current) => current.some((note) => note.id === result.note.id) ? current : [...current, result.note]);
      setNoteDraft("");
    }
  }

  async function save(updateSummary: boolean) {
    if (pending) return;
    setPending(true);
    setMessage(null);
    try {
      await persistDrafts();
      if (updateSummary) {
        const result = await fetchJson<{
          status: "completed" | "unresolved";
          analysisId: string;
          version: number;
          output?: EmailIntakeAnalysis["output"];
          unresolvedReason?: string;
        }>(`/api/v1/email-intake/emails/${emailId}/analysis`, { method: "POST", body: "{}" });
        setAnalyses((current) => [{
          id: result.analysisId,
          version: result.version,
          status: result.status,
          output: result.output ?? null,
          confidence: result.status === "completed" ? 1 : 0,
          unresolvedReason: result.unresolvedReason ?? null,
          supersedesId: current[0]?.id ?? null,
          generatedAt: new Date().toISOString(),
        }, ...current].slice(0, 5));
        setMessage(result.status === "completed" ? "Saved and added new competitive intelligence." : `Saved, but competitive analysis could not update: ${result.unresolvedReason}`);
      } else {
        setMessage("Review changes saved without calling AI.");
      }
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The review could not be saved.");
    } finally {
      setPending(false);
    }
  }

  async function sendChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const content = String(data.get("message") ?? "").trim();
    if (!content || chatPending) return;
    setChatPending(true);
    setMessage(null);
    try {
      const result = await fetchJson<{
        userMessage: EmailIntakeChatMessage;
        assistantMessage: EmailIntakeChatMessage;
      }>(`/api/v1/email-intake/emails/${emailId}/chat`, {
        method: "POST",
        body: JSON.stringify({ message: content }),
      });
      setChat((current) => [...current, result.userMessage, result.assistantMessage]);
      form.reset();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The chat turn could not be completed.");
    } finally {
      setChatPending(false);
    }
  }

  function prepareSuggestedComment(chatMessage: EmailIntakeChatMessage) {
    if (!chatMessage.suggestedCommentText || !chatMessage.suggestedQuotedText) return;
    const startOffset = bodyText.indexOf(chatMessage.suggestedQuotedText);
    if (startOffset < 0) {
      setMessage("The suggested quote no longer matches the current email body.");
      return;
    }
    setCommentDraft({
      quotedText: chatMessage.suggestedQuotedText,
      startOffset,
      endOffset: startOffset + chatMessage.suggestedQuotedText.length,
      commentText: chatMessage.suggestedCommentText,
    });
    setCommentsOpen(true);
    setMessage("Suggestion prepared. Review it beside the original email, then save explicitly.");
  }

  async function rememberPattern(patternType: EmailIntakeSenderPattern["patternType"], instruction: string) {
    try {
      const result = await fetchJson<{ pattern: EmailIntakeSenderPattern }>(
        `/api/v1/email-intake/emails/${emailId}/sender-patterns`,
        { method: "POST", body: JSON.stringify({ patternType, instruction }) },
      );
      setSenderPatterns((current) => [result.pattern, ...current]);
      setMessage("Remembered. Future turns for this sender will follow this pattern.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The pattern could not be remembered.");
    }
  }

  async function forgetPattern(patternId: string) {
    await fetchJson<{ status: string }>(
      `/api/v1/email-intake/emails/${emailId}/sender-patterns/${patternId}`,
      { method: "DELETE" },
    );
    setSenderPatterns((current) => current.filter((pattern) => pattern.id !== patternId));
  }

  async function loadArtifactPreview(kind: "safe_record" | "delivery_record") {
    const setPreview = kind === "safe_record" ? setSafeRecord : setDeliveryRecord;
    const endpoint = kind === "safe_record"
      ? `/api/v1/email-intake/emails/${emailId}/previews/record_png/signed-link`
      : `/api/v1/email-intake/emails/${emailId}/raw-preview/signed-link`;
    setPreview({ status: "loading", url: null, message: null });
    try {
      const response = await fetch(endpoint, { method: "POST", cache: "no-store" });
      const result = await response.json() as {
        url?: string;
        error?: string;
        previewStatus?: string;
        message?: string | null;
      };
      if (!response.ok || !result.url) {
        setPreview({
          status: result.previewStatus === "processing" ? "processing" : "failed",
          url: null,
          message: result.message || result.error || "This derived record is not available.",
        });
        return;
      }
      setPreview({ status: "completed", url: result.url, message: null });
    } catch (error) {
      setPreview({
        status: "failed",
        url: null,
        message: error instanceof Error ? error.message : "This derived record is not available.",
      });
    }
  }

  const selectedPreview = artifactView === "safe_record"
    ? safeRecord
    : artifactView === "delivery_record"
      ? deliveryRecord
      : null;
  return (
    <>
      <div className="email-evidence-workspace">
        <section className="email-artifact-panel" aria-labelledby="email-artifact-heading">
          <div className="email-workspace-heading">
            <div>
              <p>Source artefact</p>
              <h2 id="email-artifact-heading">Original email</h2>
              <span>Safe derivatives only; the preserved .eml remains authoritative.</span>
            </div>
            <Badge tone="positive">Owner scoped</Badge>
          </div>
          <div className="email-artifact-tabs" role="tablist" aria-label="Email artefact view">
            {([
              ["accessible_text", "Accessible text"],
              ["safe_record", "Safe visual record"],
              ["delivery_record", "Delivery record"],
            ] as const).map(([value, label]) => (
              <button
                aria-selected={artifactView === value}
                className={artifactView === value ? "active" : undefined}
                key={value}
                onClick={() => setArtifactView(value)}
                role="tab"
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          {artifactView === "accessible_text" ? (
            <div className="email-preview email-artifact-view" role="tabpanel">
              <div><span>From</span><strong>{sender}</strong></div>
              <div><span>Sent</span><strong>{sentDisplay}</strong></div>
              <div><span>Subject</span><strong>{subject}</strong></div>
              <pre ref={bodyRef} onMouseUp={captureSelection}>{bodyText}</pre>
            </div>
          ) : (
            <div className="email-artifact-view email-artifact-image-view" role="tabpanel">
              <p className="email-artifact-disclosure">
                {artifactView === "safe_record"
                  ? "A sanitized canonical record generated from extracted fields. It is not a high-fidelity reconstruction of the sender’s design."
                  : "A derived delivery snapshot that includes the forwarding wrapper. It is not the immutable MIME source or a sender-HTML rendering."}
              </p>
              {selectedPreview?.status === "idle" ? (
                <button className="button secondary" type="button" onClick={() => void loadArtifactPreview(artifactView)}>Load private record</button>
              ) : null}
              {selectedPreview?.status === "loading" ? <div className="email-review-state"><Badge tone="info">Loading</Badge><p>Requesting a short-lived owner-authorized link…</p></div> : null}
              {selectedPreview?.status === "processing" ? <div className="email-review-state"><Badge tone="warning">Processing</Badge><p>{selectedPreview.message}</p></div> : null}
              {selectedPreview?.status === "failed" ? <div className="email-review-state"><Badge tone="danger">Unavailable</Badge><p>{selectedPreview.message}</p><button className="button ghost" type="button" onClick={() => void loadArtifactPreview(artifactView)}>Retry</button></div> : null}
              {/* Signed Supabase URLs are intentionally fetched on click and bypass image optimization. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {selectedPreview?.status === "completed" && selectedPreview.url ? <img className="email-record-screenshot" src={selectedPreview.url} alt={artifactView === "safe_record" ? "Sanitized visual record of the email" : "Derived record of the delivered email"} /> : null}
            </div>
          )}
          {commentDraft ? (
            <form className="email-comment-draft" onSubmit={addComment}>
              <blockquote>{commentDraft.quotedText}</blockquote>
              <label className="email-review-field"><span>Comment on selection</span><textarea autoFocus rows={3} maxLength={2000} required value={commentDraft.commentText} onChange={(event) => setCommentDraft({ ...commentDraft, commentText: event.target.value })} /></label>
              <div className="email-inline-actions"><button className="button primary" type="submit" disabled={pending}>Add comment</button><button className="button ghost" type="button" onClick={() => setCommentDraft(null)}>Cancel</button></div>
            </form>
          ) : null}
          <p className="email-artifact-footnote">Select text in Accessible text to create an exact-quote comment. Visual Evidence v2 remains a later, versioned derivative.</p>
        </section>

        <section className="email-copilot-panel" aria-labelledby="email-copilot-heading">
          <div className="email-workspace-heading">
            <div>
              <p>Evidence Copilot</p>
              <h2 id="email-copilot-heading">Review with grounded context</h2>
              <span>Answers use this email, notes, and comments. Suggested changes require an explicit action.</span>
            </div>
            <Badge tone="info">No automatic writes</Badge>
          </div>
          <div className="email-chat-list email-copilot-chat">
            {chat.length ? chat.map((chatMessage) => (
              <article key={chatMessage.id} className={`email-chat-${chatMessage.role}`}>
                <span>{chatMessage.role === "user" ? "You" : "AI reviewer"}</span>
                <p>{chatMessage.content}</p>
                {chatMessage.suggestedCommentText ? <button className="button ghost" type="button" onClick={() => prepareSuggestedComment(chatMessage)}>Prepare comment</button> : null}
                {chatMessage.suggestedPatternType && chatMessage.suggestedPatternInstruction ? (
                  <button className="button ghost" type="button" onClick={() => void rememberPattern(chatMessage.suggestedPatternType!, chatMessage.suggestedPatternInstruction!)}>Remember this</button>
                ) : null}
              </article>
            )) : <div className="email-copilot-empty"><strong>Start with the evidence</strong><p>Ask for a fact, implication, missing detail, or an exact quote. The assistant will say when the source does not support an answer.</p></div>}
          </div>
          <form className="email-chat-form email-copilot-form" onSubmit={sendChat}>
            <label htmlFor={`email-copilot-${emailId}`}>Ask about this source</label>
            <div><input id={`email-copilot-${emailId}`} name="message" maxLength={2000} required placeholder="What is supported by this email?" /><button className="button primary" type="submit" disabled={chatPending}>{chatPending ? "Thinking…" : "Ask"}</button></div>
            <AiActionCostHint advice={copilotCostAdvice} />
          </form>
          {senderPatterns.length ? (
            <details className="email-sender-patterns">
              <summary>Remembered patterns for this sender ({senderPatterns.length})</summary>
              {senderPatterns.map((pattern) => (
                <div key={pattern.id}>
                  <span>{pattern.patternType.replaceAll("_", " ")}</span>
                  <p>{pattern.instruction}</p>
                  <button className="button ghost" type="button" onClick={() => void forgetPattern(pattern.id)}>Forget</button>
                </div>
              ))}
            </details>
          ) : null}
        </section>
      </div>

      {message ? <p className="email-review-message" role="status">{message}</p> : null}

      <CompetitiveIntelligenceAnalysis analyses={analyses} />

      <details className="email-review-context-drawer">
        <summary><span>Review context &amp; annotations</span><small>{notes.length} note{notes.length === 1 ? "" : "s"} · {comments.length} comment{comments.length === 1 ? "" : "s"}</small></summary>
        <div className="email-source-grid">
          <Section title="Your note" description="User commentary · stored separately" className="email-note-panel">
            <div className="email-note-entries">
              {notes.length ? notes.map((note) => (
                <article key={note.id}>
                  <span>{note.source === "user_supplement" ? "Note supplement" : "Original forwarding note"} · {shortDate(note.createdAt)}</span>
                  <p className="email-prose">{note.noteText}</p>
                </article>
              )) : <p className="muted">No forwarding note was identified.</p>}
            </div>
            <label className="email-review-field"><span>Add to your note</span><textarea rows={4} maxLength={5000} value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Add separate context without changing the original note" /></label>
          </Section>
          <Section title="Exact-quote comments" description="Comments remain tied to the accessible source text">
            <div className="email-comments-toolbar"><button className="button ghost" type="button" onClick={() => setCommentsOpen((open) => !open)}>{commentsOpen ? "Hide comments" : `Show comments (${comments.length})`}</button></div>
            {commentsOpen ? (
              <div className="email-comment-list">
                {comments.length ? comments.map((comment) => {
                  const quoteMatches = comment.startOffset == null || comment.endOffset == null
                    ? bodyText.includes(comment.quotedText)
                    : bodyText.slice(comment.startOffset, comment.endOffset) === comment.quotedText;
                  return (
                    <article key={comment.id}>
                      <div className="email-comment-heading"><blockquote>{comment.quotedText}</blockquote>{quoteMatches ? null : <Badge tone="warning">Quote not found</Badge>}</div>
                      {comment.isHidden ? <p className="muted">Comment hidden</p> : <textarea rows={3} maxLength={2000} value={commentEdits[comment.id] ?? comment.commentText} onChange={(event) => setCommentEdits((current) => ({ ...current, [comment.id]: event.target.value }))} />}
                      <div className="email-inline-actions">
                        <button className="button ghost" type="button" onClick={() => void updateComment(comment, comment.isHidden ? "show" : "hide")}>{comment.isHidden ? "Show" : "Hide"}</button>
                        {!comment.isHidden && commentEdits[comment.id] !== undefined && commentEdits[comment.id] !== comment.commentText ? <button className="button ghost" type="button" onClick={() => void updateComment(comment, "edit")}>Save edit</button> : null}
                        <button className="button ghost" type="button" onClick={() => void updateComment(comment, "delete")}>Delete</button>
                      </div>
                    </article>
                  );
                }) : <p className="muted">No comments yet. Select text in the Accessible text view to add one.</p>}
              </div>
            ) : null}
          </Section>
        </div>
        <div className="email-review-savebar">
          <div><strong>Review changes</strong><span>Save never calls AI. Competitive analysis runs only on explicit request, and sends this email&apos;s content to the configured AI provider under its standard API terms — no enterprise DPA is in place.</span></div>
          <div><button className="button secondary" type="button" onClick={() => void save(false)} disabled={pending}>{pending ? "Saving…" : "Save context"}</button><button className="button primary" type="button" onClick={() => void save(true)} disabled={pending}>{pending ? "Analyzing…" : "Save and analyze intelligence"}</button></div>
        </div>
      </details>
    </>
  );
}
