"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { TriageRow, TriageSuggestion } from "../lib/email-intake/triage-priority";
import { formatEmailTimestamp } from "../lib/email-intake/date-format";
import { Confidence, EmailStatus } from "./email-intake-ui";

type BulkAction = "confirm_matches" | "archive" | "unarchive" | "revert_matches";

type BulkResponse = {
  applied?: number;
  failed?: number;
  results?: Array<{ emailId: string; ok: boolean; error?: string }>;
  undo?: { action: BulkAction; emailIds: string[] } | null;
  error?: string;
};

type Toast = {
  message: string;
  tone: "positive" | "warning";
  undo: { action: BulkAction; emailIds: string[]; label: string } | null;
};

const ACTION_COPY: Record<BulkAction, { verb: string; undoLabel: string }> = {
  confirm_matches: { verb: "confirmed", undoLabel: "Undo confirmations" },
  archive: { verb: "archived", undoLabel: "Restore" },
  unarchive: { verb: "restored", undoLabel: "Archive again" },
  revert_matches: { verb: "reverted to suggested", undoLabel: "" },
};

function reasonTone(weight: number) {
  return weight < 0 ? "triage-chip--demoted" : "triage-chip--boost";
}

export function EmailTriageList({
  rows,
  emptyTitle = "Nothing waiting",
  emptyCopy = "New forwards appear here in priority order.",
  bulkActions = false,
  collapseDuplicates = true,
}: {
  rows: TriageRow[];
  emptyTitle?: string;
  emptyCopy?: string;
  bulkActions?: boolean;
  collapseDuplicates?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<string[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);

  const subjectById = useMemo(
    () => new Map(rows.map((row) => [row.email.id, row.email.subject || "Untitled forwarded email"])),
    [rows],
  );

  const copiesByCanonical = useMemo(() => {
    const groups = new Map<string, TriageRow[]>();
    for (const row of rows) {
      if (!row.duplicate) continue;
      const group = groups.get(row.duplicate.canonicalEmailId);
      if (group) group.push(row);
      else groups.set(row.duplicate.canonicalEmailId, [row]);
    }
    return groups;
  }, [rows]);

  const visibleRows = collapseDuplicates ? rows.filter((row) => !row.duplicate) : rows;

  const selectedSet = new Set(selected);
  const senderOfSelection = (() => {
    const senders = new Set(
      rows.filter((row) => selectedSet.has(row.email.id)).map((row) => row.email.originalSenderEmail ?? ""),
    );
    return senders.size === 1 ? [...senders][0] || null : null;
  })();

  function toggle(emailId: string) {
    setSelected((current) => (current.includes(emailId)
      ? current.filter((id) => id !== emailId)
      : [...current, emailId]));
  }

  function runBulk(action: BulkAction, emailIds: string[], describe: string) {
    if (!emailIds.length) return;
    setToast(null);
    startTransition(async () => {
      try {
        const response = await fetch("/api/v1/email-intake/triage/bulk", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action, emailIds }),
        });
        const result = await response.json() as BulkResponse;
        if (!response.ok) throw new Error(result.error ?? "The bulk action could not be completed.");
        const applied = result.applied ?? 0;
        const failed = result.failed ?? 0;
        const firstError = result.results?.find((entry) => !entry.ok)?.error;
        setToast({
          message: failed
            ? `${applied} ${describe} ${ACTION_COPY[action].verb}; ${failed} skipped${firstError ? ` — ${firstError}` : ""}.`
            : `${applied} ${describe} ${ACTION_COPY[action].verb}.`,
          tone: failed && !applied ? "warning" : "positive",
          undo: result.undo
            ? { ...result.undo, label: ACTION_COPY[action].undoLabel }
            : null,
        });
        setSelected([]);
        router.refresh();
      } catch (error) {
        setToast({
          message: error instanceof Error ? error.message : "The bulk action could not be completed.",
          tone: "warning",
          undo: null,
        });
      }
    });
  }

  function applySuggestion(row: TriageRow, suggestion: TriageSuggestion) {
    setToast(null);
    startTransition(async () => {
      try {
        const emailId = row.email.id;
        if (suggestion.action === "archive_duplicate") {
          runBulk("archive", [emailId], "copy");
          return;
        }
        if (suggestion.action === "needs_manual_parse") {
          router.push(`/email-intake/emails/${emailId}`);
          return;
        }
        const request = suggestion.action === "confirm_match"
          ? { url: `/api/v1/email-intake/emails/${emailId}/match-company/decision`, body: { decision: "confirm" } }
          : suggestion.action === "match_company"
            ? { url: `/api/v1/email-intake/emails/${emailId}/match-company/select`, body: { companyId: suggestion.companyId } }
            : {
                url: `/api/v1/email-intake/emails/${emailId}/sender-patterns`,
                body: {
                  patternType: "not_company",
                  instruction: `${row.email.originalSenderEmail ?? "This sender"} is not a tracked company.`,
                },
              };
        const response = await fetch(request.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request.body),
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error ?? "The suggested action could not be applied.");
        setToast({
          message: suggestion.action === "confirm_match"
            ? `${suggestion.companyName} confirmed; the email is now evidence on that company.`
            : suggestion.action === "match_company"
              ? `Matched to ${suggestion.companyName}. Confirm it to capture the evidence.`
              : "Remembered: this sender is not a tracked company.",
          tone: "positive",
          undo: suggestion.action === "confirm_match"
            ? { action: "revert_matches", emailIds: [emailId], label: "Undo confirmation" }
            : null,
        });
        router.refresh();
      } catch (error) {
        setToast({
          message: error instanceof Error ? error.message : "The suggested action could not be applied.",
          tone: "warning",
          undo: null,
        });
      }
    });
  }

  if (!visibleRows.length) {
    return <div className="empty-state"><strong>{emptyTitle}</strong><p>{emptyCopy}</p></div>;
  }

  const trackingOnlySelectable = visibleRows
    .filter((row) => row.links.total > 0 && row.links.content === 0 && row.links.social === 0)
    .map((row) => row.email.id);
  const duplicateIds = rows.filter((row) => row.duplicate).map((row) => row.email.id);

  return (
    <div className="triage-queue">
      {bulkActions ? (
        <div className="triage-bulk-bar" role="group" aria-label="Bulk triage actions">
          <span className="triage-bulk-count">{selected.length ? `${selected.length} selected` : "Select rows to act on several at once"}</span>
          <button
            type="button"
            className="button"
            disabled={pending || !selected.length}
            onClick={() => runBulk("confirm_matches", selected, selected.length === 1 ? "email" : "emails")}
          >
            {senderOfSelection ? `Confirm all from ${senderOfSelection}` : "Confirm company matches"}
          </button>
          <button
            type="button"
            className="button"
            disabled={pending || !trackingOnlySelectable.length}
            onClick={() => runBulk("archive", trackingOnlySelectable, "tracking-only emails")}
          >
            Dismiss tracking-only ({trackingOnlySelectable.length})
          </button>
          <button
            type="button"
            className="button"
            disabled={pending || !duplicateIds.length}
            onClick={() => runBulk("archive", duplicateIds, "duplicate copies")}
          >
            Archive duplicates ({duplicateIds.length})
          </button>
        </div>
      ) : null}

      {toast ? (
        <div className={`triage-toast triage-toast--${toast.tone}`} role="status">
          <span>{toast.message}</span>
          {toast.undo ? (
            <button
              type="button"
              className="text-link"
              disabled={pending}
              onClick={() => runBulk(toast.undo!.action, toast.undo!.emailIds, "emails")}
            >
              {toast.undo.label}
            </button>
          ) : null}
          <button type="button" className="text-link" onClick={() => setToast(null)}>Dismiss</button>
        </div>
      ) : null}

      <div className="email-list">
        {visibleRows.map((row) => {
          const copies = copiesByCanonical.get(row.email.id) ?? [];
          const expanded = expandedGroups.includes(row.email.id);
          return (
            <div className="triage-row" key={row.email.id}>
              <div className="triage-row-main">
                {bulkActions ? (
                  <label className="triage-select">
                    <input
                      type="checkbox"
                      checked={selectedSet.has(row.email.id)}
                      onChange={() => toggle(row.email.id)}
                      aria-label={`Select ${row.email.subject || "forwarded email"}`}
                    />
                  </label>
                ) : null}
                <Link className="email-row triage-row-link" href={`/email-intake/emails/${row.email.id}`}>
                  <span className={`email-row-mark email-row-mark--${row.email.parsingStatus}`} aria-hidden="true">
                    {row.email.originalSenderName?.slice(0, 1).toUpperCase() || "@"}
                  </span>
                  <span className="email-row-copy">
                    <span className="email-row-topline">
                      <strong>{row.email.subject || row.email.bodySnippet || "Untitled forwarded email"}</strong>
                      <time>{formatEmailTimestamp(row.email.sentAt ?? row.email.receivedAt)}</time>
                    </span>
                    <span className="email-row-subline">
                      <span>{row.email.originalSenderName || row.email.originalSenderEmail || "Sender not identified"}</span>
                      {row.email.noteText ? <span className="email-note-indicator">Note</span> : null}
                    </span>
                    <span className="triage-chips">
                      {row.priority.reasons.slice(0, 3).map((reason) => (
                        <span className={`triage-chip ${reasonTone(reason.weight)}`} key={reason.code}>{reason.label}</span>
                      ))}
                      {copies.length ? (
                        <span className="triage-chip triage-chip--demoted">
                          {copies.length === 1 ? "1 linked copy" : `${copies.length} linked copies`}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span className="email-row-status">
                    <EmailStatus status={row.email.parsingStatus} />
                    <Confidence value={row.email.overallConfidence} />
                  </span>
                </Link>
              </div>
              {row.suggestion ? (
                <div className="triage-suggestion">
                  <button
                    type="button"
                    className="button primary triage-suggestion-action"
                    disabled={pending}
                    onClick={() => applySuggestion(row, row.suggestion!)}
                  >
                    {row.suggestion.label}
                  </button>
                  <p>{row.suggestion.reason}</p>
                </div>
              ) : null}
              {copies.length ? (
                <div className="triage-duplicates">
                  <button type="button" className="text-link" onClick={() => setExpandedGroups((current) => (
                    current.includes(row.email.id)
                      ? current.filter((id) => id !== row.email.id)
                      : [...current, row.email.id]
                  ))}>
                    {expanded ? "Hide linked copies" : `Show ${copies.length === 1 ? "the linked copy" : `${copies.length} linked copies`}`}
                  </button>
                  {expanded ? (
                    <ul>
                      {copies.map((copy) => (
                        <li key={copy.email.id}>
                          <Link href={`/email-intake/emails/${copy.email.id}`}>
                            {copy.email.subject || "Untitled forwarded email"}
                          </Link>
                          <span>
                            {copy.duplicate?.kind === "exact"
                              ? "identical to"
                              : `${Math.round((copy.duplicate?.similarity ?? 0) * 100)}% match with`}
                            {" "}
                            {subjectById.get(row.email.id)} · preserved, never deleted
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
