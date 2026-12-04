"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CiCompanySuggestionEvidence, CiReviewDecision } from "../../../lib/competitive-intelligence/types";
import { RejectionReasonSelect } from "../../competitive-intelligence-actions";
import { nextOpenItem, type ReviewItemStatus, type ReviewOutcome } from "../../../lib/competitive-intelligence/review-outcome";
import type { DiffPart } from "../../../lib/text-diff";
import { evidenceHref } from "../../../lib/competitive-intelligence/evidence-link";

/**
 * Pieces every review kind shares: per-item decision state, the Accept / Edit / Reject
 * control, the rejection reason, and the evidence reference list.
 */

export type DecisionMap = Record<string, CiReviewDecision | undefined>;
export type TextMap = Record<string, string | undefined>;

export function useDecisionState() {
  const [decisions, setDecisions] = useState<DecisionMap>({});
  const [edits, setEdits] = useState<TextMap>({});
  const [reasons, setReasons] = useState<TextMap>({});
  function reset() {
    setDecisions({});
    setEdits({});
    setReasons({});
  }
  function decide(id: string, decision: CiReviewDecision) {
    setDecisions((state) => ({ ...state, [id]: decision }));
  }
  function edit(id: string, value: string) {
    setEdits((state) => ({ ...state, [id]: value }));
  }
  function reason(id: string, value: string) {
    setReasons((state) => ({ ...state, [id]: value }));
  }
  function acceptAll(ids: string[]) {
    // Never overwrite a decision the reviewer already made.
    setDecisions((state) => ({ ...Object.fromEntries(ids.map((id) => [id, "accept" as const])), ...Object.fromEntries(Object.entries(state).filter(([, value]) => value)) }));
  }
  return { decisions, edits, reasons, reset, decide, edit, reason, acceptAll, setDecisions };
}

const DECISION_HINTS: Record<CiReviewDecision, string> = {
  accept: "Save as written",
  edit: "Fix the wording, then save",
  reject: "Not added; kept in history",
};

export function DecisionButtons({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: CiReviewDecision | undefined;
  disabled: boolean;
  onChange: (id: string, decision: CiReviewDecision) => void;
}) {
  return (
    <div className="ci-feedback-choice ci-decision-choice" role="group" aria-label="Your decision">
      {(["accept", "edit", "reject"] as const).map((decision) => (
        <button
          type="button"
          key={decision}
          data-decision={decision}
          className={value === decision ? "active" : ""}
          aria-pressed={value === decision}
          disabled={disabled}
          onClick={() => onChange(id, decision)}
        >
          <span>{decision[0].toUpperCase() + decision.slice(1)}</span>
          <small>{DECISION_HINTS[decision]}</small>
        </button>
      ))}
    </div>
  );
}

/** The live answer to "what happens if I apply this?", right under the decision buttons. */
export function OutcomeLine({ outcome }: { outcome: ReviewOutcome }) {
  return (
    <p className="ci-outcome" data-tone={outcome.tone} aria-live="polite">
      <strong>{outcome.headline}.</strong> <span>{outcome.detail}</span>
    </p>
  );
}

export function DecisionBadge({ decision, waitingFor }: { decision: CiReviewDecision | undefined; waitingFor?: "answer" | "reason" }) {
  if (waitingFor) return <span className="ci-decision-badge" data-decision="waiting">{waitingFor === "answer" ? "Needs an answer" : "Needs a reason"}</span>;
  const label = decision === "accept" ? "Accepted" : decision === "edit" ? "Edited" : decision === "reject" ? "Rejected" : "Proposed";
  return <span className="ci-decision-badge" data-decision={decision ?? "none"}>{label}</span>;
}

/** Shows what incoming text adds or drops compared with what is already stored. */
export function DiffText({ parts, side }: { parts: DiffPart[]; side: "existing" | "incoming" }) {
  return (
    <p className="ci-diff-text">
      {parts.map((part, index) => (
        <span key={index} data-diff={part.kind === "same" ? undefined : side === "existing" ? "removed" : "added"}>{part.text}{" "}</span>
      ))}
    </p>
  );
}

export function RejectionReason({
  id,
  decision,
  value,
  onChange,
}: {
  id: string;
  decision: CiReviewDecision | undefined;
  value: string | undefined;
  onChange: (id: string, value: string) => void;
}) {
  return decision === "reject" ? (
    <RejectionReasonSelect value={value ?? ""} onChange={(next) => onChange(id, next)} />
  ) : null;
}

export function EvidenceReferenceList({
  references,
  storedLabel = "Open stored evidence",
  originalLabel = "Open original page ↗",
  showFirst,
}: {
  references: CiCompanySuggestionEvidence[];
  storedLabel?: string;
  originalLabel?: string;
  /** Show this many quotes and fold the rest behind a "more quotes" toggle. */
  showFirst?: number;
}) {
  const quote = (reference: CiCompanySuggestionEvidence, index: number) => (
    <div key={`${reference.evidenceId}-${index}`}>
      <small className="ci-eyebrow">Quoted from the source</small>
      <blockquote>“{reference.excerpt}”</blockquote>
      <p>{reference.claim}</p>
      <span>
        <a href={evidenceHref(reference, "review")}>{storedLabel}</a>
        {" · "}
        <a href={reference.sourceUrl} target="_blank" rel="noreferrer">{originalLabel}</a>
      </span>
    </div>
  );
  const lead = showFirst === undefined ? references : references.slice(0, showFirst);
  const rest = showFirst === undefined ? [] : references.slice(showFirst);
  return (
    <div className="ci-review-evidence">
      {lead.map(quote)}
      {rest.length ? (
        <details className="ci-evidence-more">
          <summary>{rest.length} more quote{rest.length === 1 ? "" : "s"}</summary>
          <div className="ci-review-evidence">{rest.map((reference, index) => quote(reference, index + lead.length))}</div>
        </details>
      ) : null}
    </div>
  );
}

export function EditableStatement({
  id,
  label,
  editing,
  value,
  fallback,
  onChange,
}: {
  id: string;
  label: string;
  editing: boolean;
  value: string | undefined;
  fallback: string;
  onChange: (id: string, value: string) => void;
}) {
  return (
    <div className="ci-fact-statement">
      {editing ? (
        <textarea
          aria-label={label}
          value={value ?? fallback}
          onChange={(event) => onChange(id, event.target.value)}
        />
      ) : <strong>{fallback}</strong>}
    </div>
  );
}

export const confidenceLabel = (value: number) => (value >= 80 ? "High" : value >= 60 ? "Medium" : "Low");

export function scrollToItem(id: string | null | undefined) {
  const element = id ? document.querySelector<HTMLElement>(`[data-review-item="${CSS.escape(id)}"]`) : null;
  if (!element) return;
  element.scrollIntoView({ behavior: "smooth", block: "start" });
  element.focus({ preventScroll: true });
}

/**
 * After a batch is applied the page refreshes and the settled set disappears, which used to
 * leave the reviewer somewhere down an unrelated part of the page. This waits for the
 * refresh, then brings the next set that still needs review into view; when nothing is
 * left it returns to the top of the queue, where the way back (to setup, to the company)
 * is. No click needed.
 */
export function scrollToNextReview(settledIds: string[]) {
  let tries = 0;
  const tick = () => {
    const stillRendered = settledIds.some((id) => document.querySelector(`[data-review-item="${CSS.escape(id)}"]`));
    if (stillRendered && tries < 24) {
      tries += 1;
      window.setTimeout(tick, 250);
      return;
    }
    const next = [...document.querySelectorAll<HTMLElement>("[data-review-item]")].find((element) => !settledIds.includes(element.dataset.reviewItem ?? ""));
    if (next) {
      const group = next.closest<HTMLElement>(".ci-rq-group") ?? next;
      group.scrollIntoView({ behavior: "smooth", block: "start" });
      next.focus({ preventScroll: true });
      return;
    }
    const anchor = document.querySelector<HTMLElement>("[data-review-anchor]") ?? document.getElementById("profile-review");
    if (anchor) anchor.scrollIntoView({ behavior: "smooth", block: "start" });
    else window.scrollTo({ top: 0, behavior: "smooth" });
  };
  window.setTimeout(tick, 250);
}

/**
 * Which item of a set is open. Reviews run one card at a time: by default the first item
 * that still needs something is open, and settling an item opens the next one.
 */
export function useReviewFocus() {
  // undefined: follow the first item that still needs something. null: every row closed.
  const [openId, setOpenId] = useState<string | null | undefined>(undefined);
  // The card opened after a decision is taller than the row it replaces: once it has
  // rendered, bring its top under the sticky bar.
  const scrollTarget = useRef<string | null>(null);
  useEffect(() => {
    if (!scrollTarget.current) return;
    scrollToItem(scrollTarget.current);
    scrollTarget.current = null;
  }, [openId]);
  return {
    openId,
    setOpenId,
    /** After `id` changed: stay if it still blocks, otherwise open the next blocking item. */
    advance(ids: string[], blocking: string[], id: string) {
      if (blocking.includes(id)) return setOpenId(id);
      const following = nextOpenItem(ids, blocking, id);
      // Nothing left to decide: show the whole set again, right under the Apply bar.
      scrollTarget.current = following ?? ids[0] ?? null;
      setOpenId(following);
    },
    goTo(id: string | null | undefined) {
      if (!id) return;
      scrollTarget.current = id;
      setOpenId(id);
      if (id === openId) scrollToItem(id);
    },
  };
}

/** The sticky bar of a set: progress, what is still missing, and the only Apply button. */
export function ReviewToolbar({ eyebrow, total, blockingCount, missing, tally, recommended, pending, applyDisabled, onAcceptRecommended, onNext, onApply, children }: {
  eyebrow: string;
  total: number;
  blockingCount: number;
  /** "2 need a decision · 1 needs a rejection reason" */
  missing: string;
  tally: { accept: number; edit: number; reject: number };
  recommended: number;
  pending: boolean;
  applyDisabled?: boolean;
  onAcceptRecommended: () => void;
  onNext: () => void;
  onApply: () => void;
  children?: ReactNode;
}) {
  const complete = blockingCount === 0;
  return (
    <div className="ci-review-toolbar ci-review-toolbar--progress" data-complete={complete || undefined}>
      <div>
        <span className="ci-eyebrow">{eyebrow}</span>
        <strong aria-live="polite">
          {complete ? `All ${total} decided. Apply to save them.` : `${total - blockingCount} of ${total} decided`}
        </strong>
        <span>
          {complete
            ? `${tally.accept} accept · ${tally.edit} edit · ${tally.reject} reject. Nothing is saved until you apply; evidence is never changed.`
            : `${missing}. Nothing is saved until you apply.`}
        </span>
        <progress className="ci-review-progress" max={total} value={total - blockingCount} aria-label="Review progress" />
      </div>
      <div className="ci-form-footer">
        {recommended ? (
          <button
            type="button"
            className="button quiet"
            disabled={pending}
            title="Marks every undecided item at 80% confidence or more as accepted. You can still change each one."
            onClick={onAcceptRecommended}
          >
            Accept {recommended} at 80%+
          </button>
        ) : null}
        {!complete ? <button type="button" className="button secondary" onClick={onNext}>Next open item</button> : null}
        <button type="button" className="button primary" disabled={pending || !complete || applyDisabled} onClick={onApply} title={complete ? undefined : "Decide on every item first"}>
          {pending ? "Applying…" : `Apply ${total} decision${total === 1 ? "" : "s"}`}
        </button>
      </div>
      {children}
    </div>
  );
}

/**
 * One queue item. Closed, it is a single row: what it says and where it stands. Open, it
 * reads top to bottom in the order you act: the suggestion, the evidence, then the decision.
 */
export function ReviewItemShell({ id, open, status, decision, eyebrow, confidence, help, summary, outcome, onOpen, children }: {
  id: string;
  open: boolean;
  status: ReviewItemStatus;
  decision: CiReviewDecision | undefined;
  eyebrow: string;
  confidence: number;
  help?: string;
  summary: string;
  outcome: ReviewOutcome;
  onOpen: () => void;
  children: ReactNode;
}) {
  const waitingFor = status === "needs_match" ? "answer" as const : status === "needs_reason" ? "reason" as const : undefined;
  const settled = status === "done";
  return (
    <article
      className="ci-review-card ci-fact-card ci-rq-card"
      data-review-item={id}
      data-decision={decision ?? "none"}
      data-status={status}
      data-open={open || undefined}
      tabIndex={-1}
    >
      <button type="button" className="ci-rq-row" aria-expanded={open} onClick={onOpen}>
        <span className="ci-rq-row-main">
          <span className="ci-eyebrow">{eyebrow} · <span className="ci-confidence" data-level={confidenceLabel(confidence).toLowerCase()} title={help}>{confidenceLabel(confidence)} confidence · {confidence}%</span></span>
          {open ? null : <span className="ci-rq-row-summary">{summary}</span>}
          {!open && settled ? <span className="ci-rq-row-outcome">{outcome.headline}</span> : null}
        </span>
        <DecisionBadge decision={decision} waitingFor={waitingFor} />
        <span className="ci-rq-row-toggle" aria-hidden="true">{open ? "Close" : settled ? "Change" : "Open"}</span>
      </button>
      {open ? children : null}
    </article>
  );
}

/** What the decision will do, plus a way out of the card once it needs nothing more. */
export function SettledLine({ status, decision, outcome, onDone }: { status: ReviewItemStatus; decision: CiReviewDecision | undefined; outcome: ReviewOutcome; onDone: () => void }) {
  if (status !== "done") return null;
  return (
    <div className="ci-rq-settled">
      <OutcomeLine outcome={outcome} />
      <button type="button" className="button secondary" onClick={onDone}>
        {decision === "edit" ? "Done editing · next item" : "Next item"}
      </button>
    </div>
  );
}
