import Link from "next/link";
import type { EmailIntakeIngestionIssue, EmailIntakeListItem, EmailIntakeStatus } from "../lib/email-intake/types";
import { Badge } from "./ui";

export function formatEmailDate(value: string | null) {
  if (!value) return "Date not identified";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function statusTone(status: EmailIntakeStatus) {
  if (status === "processed") return "positive" as const;
  if (status === "failed" || status === "quarantined") return "danger" as const;
  if (status === "needs_review") return "warning" as const;
  return "neutral" as const;
}

export function Confidence({ value }: { value: number }) {
  const percent = Math.round(value * 100);
  const tone = percent >= 90 ? "positive" : percent >= 70 ? "info" : "warning";
  return <Badge tone={tone}>{percent}% confidence</Badge>;
}

export function EmailStatus({ status }: { status: EmailIntakeStatus }) {
  return <Badge tone={statusTone(status)}>{status.replaceAll("_", " ")}</Badge>;
}

export function EmailList({ emails, emptyTitle = "No captured emails yet", emptyCopy = "Use manual capture to preserve and parse the first forwarded email." }: {
  emails: EmailIntakeListItem[];
  emptyTitle?: string;
  emptyCopy?: string;
}) {
  if (!emails.length) {
    return <div className="empty-state"><strong>{emptyTitle}</strong><p>{emptyCopy}</p></div>;
  }
  return (
    <div className="email-list">
      {emails.map((email) => (
        <Link className="email-row" href={`/email-intake/emails/${email.id}`} key={email.id}>
          <span className={`email-row-mark email-row-mark--${email.parsingStatus}`} aria-hidden="true">{email.originalSenderName?.slice(0, 1).toUpperCase() || "@"}</span>
          <span className="email-row-copy">
            <span className="email-row-topline">
              <strong>{email.subject || email.bodySnippet || "Untitled forwarded email"}</strong>
              <time>{formatEmailDate(email.sentAt ?? email.receivedAt)}</time>
            </span>
            <span className="email-row-subline">
              <span>{email.originalSenderName || email.originalSenderEmail || "Sender not identified"}</span>
              {email.noteText ? <span className="email-note-indicator">Note</span> : null}
              {email.matchedDocumentType ? <span className="email-match-label">Matched {email.matchedDocumentType.replaceAll("_", " ")}</span> : null}
            </span>
          </span>
          <span className="email-row-status"><EmailStatus status={email.parsingStatus} /><Confidence value={email.overallConfidence} /></span>
          <span className="row-link" aria-hidden="true">→</span>
        </Link>
      ))}
    </div>
  );
}

export function EmailIngestionIssueList({ issues, emptyTitle }: {
  issues: EmailIntakeIngestionIssue[];
  emptyTitle: string;
}) {
  if (!issues.length) return <div className="empty-state"><strong>{emptyTitle}</strong></div>;
  return (
    <div className="email-list">
      {issues.map((issue) => (
        <div className="email-row" key={issue.id}>
          <span className={`email-row-mark email-row-mark--${issue.status}`} aria-hidden="true">!</span>
          <span className="email-row-copy">
            <span className="email-row-topline"><strong>{issue.forwardingSender}</strong><time>{formatEmailDate(issue.receivedAt)}</time></span>
            <span className="email-row-subline"><span>{issue.reason || issue.failureCode || "Inbound processing did not complete."}</span><span>{issue.inboundRecipient}</span></span>
          </span>
          <span className="email-row-status"><EmailStatus status={issue.status} /></span>
        </div>
      ))}
    </div>
  );
}
