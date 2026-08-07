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
import { Badge, Section } from "./ui";

type CommentDraft = {
  quotedText: string;
  startOffset: number;
  endOffset: number;
  commentText: string;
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
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function ScreenshotControl({ emailId }: { emailId: string }) {
  const [state, setState] = useState<"idle" | "loading" | "processing" | "failed" | "completed">("idle");
  const [url, setUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function loadScreenshot() {
    setState("loading");
    setMessage(null);
    try {
      const response = await fetch(
        `/api/v1/email-intake/emails/${emailId}/previews/record_png/signed-link`,
        { method: "POST", cache: "no-store" },
      );
      const result = await response.json() as {
        url?: string;
        error?: string;
        previewStatus?: string;
        message?: string | null;
      };
      if (!response.ok || !result.url) {
        setState(result.previewStatus === "processing" ? "processing" : "failed");
        setMessage(result.message || result.error || "Screenshot is not available.");
        return;
      }
      setUrl(result.url);
      setState("completed");
    } catch (error) {
      setState("failed");
      setMessage(error instanceof Error ? error.message : "Screenshot is not available.");
    }
  }

  return (
    <Section
      title="Screenshot"
      description="Current sanitized record preview · link expires after 60 seconds"
      action={<button className="button secondary" type="button" onClick={loadScreenshot} disabled={state === "loading"}>{state === "loading" ? "Checking…" : state === "failed" ? "Retry" : "Show screenshot"}</button>}
    >
      {state === "idle" ? <p className="muted email-review-copy">The screenshot is fetched only when you ask for it.</p> : null}
      {state === "processing" ? <div className="email-review-state"><Badge tone="warning">Processing</Badge><p>{message}</p></div> : null}
      {state === "failed" ? <div className="email-review-state"><Badge tone="danger">Unavailable</Badge><p>{message}</p></div> : null}
      {/* Signed Supabase URLs are intentionally fetched on click and bypass image optimization. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {state === "completed" && url ? <img className="email-record-screenshot" src={url} alt="Sanitized screenshot of the original email" /> : null}
    </Section>
  );
}

function RawScreenshotControl({ emailId }: { emailId: string }) {
  const [state, setState] = useState<"idle" | "loading" | "failed" | "completed">("idle");
  const [url, setUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function loadScreenshot() {
    setState("loading");
    setMessage(null);
    try {
      const response = await fetch(
        `/api/v1/email-intake/emails/${emailId}/raw-preview/signed-link`,
        { method: "POST", cache: "no-store" },
      );
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) {
        setState("failed");
        setMessage(result.error || "The as-received screenshot is not available.");
        return;
      }
      setUrl(result.url);
      setState("completed");
    } catch (error) {
      setState("failed");
      setMessage(error instanceof Error ? error.message : "The as-received screenshot is not available.");
    }
  }

  return (
    <Section
      title="As received"
      description="Snapshot of Subject/From/Date/body exactly as delivered, forwarding note included — captured before parsing"
      action={<button className="button secondary" type="button" onClick={loadScreenshot} disabled={state === "loading"}>{state === "loading" ? "Checking…" : state === "failed" ? "Retry" : "Show screenshot"}</button>}
    >
      {state === "idle" ? <p className="muted email-review-copy">Fetched only when you ask for it.</p> : null}
      {state === "failed" ? <div className="email-review-state"><Badge tone="danger">Unavailable</Badge><p>{message}</p></div> : null}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {state === "completed" && url ? <img className="email-record-screenshot" src={url} alt="Screenshot of the email exactly as received" /> : null}
    </Section>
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
        setMessage(result.status === "completed" ? "Saved and updated the AI summary." : `Saved, but the summary could not update: ${result.unresolvedReason}`);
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

  const latestCompleted = analyses.find((analysis) => analysis.status === "completed" && analysis.output);
  const latestAttempt = analyses[0];

  return (
    <>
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
        <Section title="Original email" description="Derived, safe text preview · select body text to comment">
          <div className="email-preview">
            <div><span>From</span><strong>{sender}</strong></div>
            <div><span>Sent</span><strong>{sentDisplay}</strong></div>
            <div><span>Subject</span><strong>{subject}</strong></div>
            <pre ref={bodyRef} onMouseUp={captureSelection}>{bodyText}</pre>
          </div>
          {commentDraft ? (
            <form className="email-comment-draft" onSubmit={addComment}>
              <blockquote>{commentDraft.quotedText}</blockquote>
              <label className="email-review-field"><span>Comment on selection</span><textarea autoFocus rows={3} maxLength={2000} required value={commentDraft.commentText} onChange={(event) => setCommentDraft({ ...commentDraft, commentText: event.target.value })} /></label>
              <div className="email-inline-actions"><button className="button primary" type="submit" disabled={pending}>Add comment</button><button className="button ghost" type="button" onClick={() => setCommentDraft(null)}>Cancel</button></div>
            </form>
          ) : null}
          <div className="email-comments-toolbar">
            <button className="button ghost" type="button" onClick={() => setCommentsOpen((open) => !open)}>{commentsOpen ? "Hide comments" : `Show comments (${comments.length})`}</button>
          </div>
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
              }) : <p className="muted">No comments yet. Select text in the original body to add one.</p>}
            </div>
          ) : null}
        </Section>
      </div>

      <div className="email-review-savebar">
        <div><strong>Review changes</strong><span>Save never calls AI. Summary updates happen only on explicit request.</span></div>
        <div><button className="button secondary" type="button" onClick={() => void save(false)} disabled={pending}>{pending ? "Saving…" : "Save"}</button><button className="button primary" type="button" onClick={() => void save(true)} disabled={pending}>{pending ? "Working…" : "Save and update summary"}</button></div>
      </div>
      {message ? <p className="email-review-message" role="status">{message}</p> : null}

      <ScreenshotControl emailId={emailId} />
      <RawScreenshotControl emailId={emailId} />

      <Section title="AI summary" description="Versioned, evidence-cited review through the AI Reasoning Router">
        {latestAttempt?.status === "unresolved" ? <div className="email-review-state"><Badge tone="warning">Latest update unresolved</Badge><p>{latestAttempt.unresolvedReason}</p></div> : null}
        {latestCompleted?.output ? (
          <div className="email-analysis-output">
            <div><h3>Summary</h3><p>{latestCompleted.output.summary}</p></div>
            <div><h3>Relationship context</h3><p>{latestCompleted.output.context}</p></div>
            <div><h3>Key facts</h3>{latestCompleted.output.keyFacts.length ? <ul>{latestCompleted.output.keyFacts.map((fact, index) => <li key={`${fact.quote}-${index}`}><strong>{fact.text}</strong><blockquote>{fact.quote}</blockquote><span>{fact.source}</span></li>)}</ul> : <p className="muted">No grounded key facts returned.</p>}</div>
            <div><h3>Suggested PMM next steps</h3>{latestCompleted.output.nextSteps.length ? <ol>{latestCompleted.output.nextSteps.map((step, index) => <li key={`${step.text}-${index}`}><strong>{step.text}</strong>{step.basis ? <blockquote>{step.basis}</blockquote> : <span>No evidence basis supplied</span>}</li>)}</ol> : <p className="muted">No next steps returned.</p>}</div>
          </div>
        ) : <div className="empty-state"><strong>No completed AI summary</strong><p>Save your review first, then explicitly update the summary.</p></div>}
        {analyses.length ? <details className="email-analysis-history"><summary>Version history ({analyses.length})</summary>{analyses.map((analysis) => <div key={analysis.id}><span>Version {analysis.version} · {shortDate(analysis.generatedAt)}</span><Badge tone={analysis.status === "completed" ? "positive" : "warning"}>{analysis.status}</Badge></div>)}</details> : null}
      </Section>

      <Section title="Ask about this email" description="Answers use only this email, its notes, and comments · suggestions never save themselves">
        <div className="email-chat-list">
          {chat.length ? chat.map((chatMessage) => (
            <article key={chatMessage.id} className={`email-chat-${chatMessage.role}`}>
              <span>{chatMessage.role === "user" ? "You" : "AI reviewer"}</span>
              <p>{chatMessage.content}</p>
              {chatMessage.suggestedCommentText ? <button className="button ghost" type="button" onClick={() => prepareSuggestedComment(chatMessage)}>Save as comment</button> : null}
              {chatMessage.suggestedPatternType && chatMessage.suggestedPatternInstruction ? (
                <button
                  className="button ghost"
                  type="button"
                  onClick={() => void rememberPattern(chatMessage.suggestedPatternType!, chatMessage.suggestedPatternInstruction!)}
                >
                  Remember this
                </button>
              ) : null}
            </article>
          )) : <p className="muted">Ask for a fact, implication, or missing detail. The assistant will say when the evidence is not present.</p>}
        </div>
        <form className="email-chat-form" onSubmit={sendChat}><input name="message" maxLength={2000} required placeholder="What does this email imply for our campaign?" /><button className="button primary" type="submit" disabled={chatPending}>{chatPending ? "Thinking…" : "Ask"}</button></form>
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
      </Section>
    </>
  );
}
