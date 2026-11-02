"use client";

import { useMemo, useState } from "react";
import type {
  CiCompany,
  CiEventCandidate,
  CiSignalCandidate,
} from "../../../lib/competitive-intelligence/types";
import {
  buildDecisionList,
  reviewEndpoint,
  type CiProfileReviewGroup,
} from "../../../lib/competitive-intelligence/profile-review-queue";
import {
  blockingItems,
  describeTally,
  eventOutcome,
  signalOutcome,
  tallyDecisions,
} from "../../../lib/competitive-intelligence/review-outcome";
import { diffWords } from "../../../lib/text-diff";
import { StatusMessage, useApiAction } from "../../competitive-intelligence-actions";
import type { ToastAction } from "../toast";
import {
  DecisionBadge,
  DecisionButtons,
  DiffText,
  EditableStatement,
  EvidenceReferenceList,
  OutcomeLine,
  RejectionReason,
  useDecisionState,
  type DecisionMap,
  type TextMap,
} from "./shared";

type CandidateGroup = Extract<CiProfileReviewGroup, { kind: "event" | "signal" }>;
type MatchMap = Record<string, "same" | "new" | undefined>;

const CLAIM_TYPE_LABELS: Record<CiSignalCandidate["claimType"], string> = {
  1: "verifiable fact",
  2: "self-description",
  3: "third-party experience",
  4: "opinion",
};

const CLAIM_TYPE_HELP: Record<CiSignalCandidate["claimType"], string> = {
  1: "Can be checked against a record, so it is safe to build on.",
  2: "The company says this about itself; treat it as their claim.",
  3: "A customer or analyst experience; useful context, not proof.",
  4: "A view or judgement; keep it separate from facts.",
};

const confidenceLabel = (value: number) => (value >= 80 ? "High" : value >= 60 ? "Medium" : "Low");

function scrollToItem(id: string | undefined) {
  const element = id ? document.querySelector<HTMLElement>(`[data-review-item="${CSS.escape(id)}"]`) : null;
  if (!element) return;
  element.scrollIntoView({ behavior: "smooth", block: "start" });
  element.focus({ preventScroll: true });
}

/**
 * Event and signal candidate sets. Items are rendered by kind; the decision list,
 * completeness rule and Apply call are the same as for profile reviews.
 */
export function CandidateSetReview({ company, review }: { company: CiCompany; review: CandidateGroup }) {
  const { act, pending, message, tone } = useApiAction();
  const state = useDecisionState();
  const [matches, setMatches] = useState<MatchMap>({});
  const items = review.source.items.filter((item) => item.status === "proposed");
  const ids = items.map((item) => item.id);
  const needsMatch = useMemo(
    () => new Set(items.filter((item): item is CiSignalCandidate => "statement" in item && Boolean(item.matchesSignalId)).map((item) => item.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [review.source.items],
  );
  if (!items.length) return null;
  const tally = tallyDecisions(ids, state.decisions);
  const blocking = blockingItems({ ids, decisions: state.decisions, reasons: state.reasons, needsMatch, matches });
  const complete = blocking.length === 0;
  const reviewed = ids.length - tally.open;
  const defaults = Object.fromEntries(items.map((item) => [
    item.id,
    "statement" in item ? item.statement : item.description,
  ]));
  const title = review.kind === "event" ? "Event candidates" : "Signal candidates";
  const destination = review.kind === "event"
    ? { label: "See the timeline", href: `/context?tab=timeline&scope=${company.id}` }
    : { label: "See accepted signals", href: `/exploration?tab=signals&scope=${company.id}` };

  function submit() {
    const summary = describeTally(tally);
    void act(
      reviewEndpoint(company.id, review),
      { decisions: buildDecisionList(ids, { decisions: state.decisions, edits: state.edits, reasons: state.reasons, defaults, matches }) },
      {
        success: `${review.kind === "event" ? "Events" : "Signals"} reviewed: ${summary}.${tally.accept + tally.edit ? ` ${review.kind === "event" ? "They are on the timeline" : "They are in Exploration → Signals"}.` : ""}`,
        toastAction: (): ToastAction => {
          const others = [...document.querySelectorAll<HTMLElement>("[data-review-item]")].filter((element) => !ids.includes(element.dataset.reviewItem ?? ""));
          if (others.length) return { label: "Next review item", onClick: () => scrollToItem(others[0].dataset.reviewItem) };
          return tally.accept + tally.edit ? destination : { label: "Back to company", href: `/competitive-intelligence/companies/${company.id}` };
        },
      },
    );
  }
  const itemState = {
    pending,
    decisions: state.decisions,
    edits: state.edits,
    reasons: state.reasons,
    onDecide: state.decide,
    onEdit: state.edit,
    onReason: state.reason,
  };
  return (
    <div className="ci-review-list" role="group" aria-label={`${title} ${review.source.id}`}>
      <div className="ci-record-topline">
        <strong>{title}</strong>
        <span>{review.pendingCount} pending</span>
      </div>
      <div className="ci-review-toolbar ci-review-toolbar--progress">
        <div>
          <strong>{reviewed} of {ids.length} reviewed</strong>
          <span>
            {review.kind === "event" ? "Dated from evidence" : "Statements with context"}, ranked by confidence.
            Each card shows what accepting it would change.
          </span>
          <progress className="ci-review-progress" max={ids.length} value={reviewed} aria-label="Review progress" />
        </div>
        <div className="ci-form-footer">
          {tally.open ? (
            <button type="button" className="button secondary" onClick={() => scrollToItem(ids.find((id) => !state.decisions[id]))}>
              Jump to next unreviewed
            </button>
          ) : null}
          <button
            type="button"
            className="button secondary"
            disabled={pending}
            onClick={() => state.acceptAll(items.filter((item) => item.confidence >= 80).map((item) => item.id))}
          >
            Accept recommended (80%+)
          </button>
        </div>
      </div>
      {review.kind === "event"
        ? items.map((item) => <EventCandidateCard key={item.id} candidate={item as CiEventCandidate} {...itemState} />)
        : items.map((item) => (
            <SignalCandidateCard key={item.id} candidate={item as CiSignalCandidate} {...itemState} match={matches[item.id]} onMatch={(id, value) => setMatches((current) => ({ ...current, [id]: value }))} />
          ))}
      <div className="ci-apply-bar">
        <div>
          <strong>{tally.accept} accept · {tally.edit} edit · {tally.reject} reject{tally.open ? ` · ${tally.open} not reviewed` : ""}</strong>
          <span>
            {complete
              ? "Nothing is saved until you press Apply review. Evidence is never changed."
              : `${blocking.length} item${blocking.length === 1 ? "" : "s"} still need${blocking.length === 1 ? "s" : ""} a decision${items.some((item) => state.decisions[item.id] === "reject" && !state.reasons[item.id]) ? ", a rejection reason" : ""}${blocking.some((id) => needsMatch.has(id) && state.decisions[id] && state.decisions[id] !== "reject") ? " or a same-signal answer" : ""}.`}
          </span>
        </div>
        <div className="ci-form-footer">
          {!complete ? <button type="button" className="button secondary" onClick={() => scrollToItem(blocking[0])}>Show first open item</button> : null}
          <button type="button" className="button primary" disabled={pending || !complete} onClick={submit}>
            {pending ? "Applying…" : "Apply review"}
          </button>
        </div>
        <StatusMessage message={message} tone={tone} />
      </div>
    </div>
  );
}

interface ItemState {
  pending: boolean;
  decisions: DecisionMap;
  edits: TextMap;
  reasons: TextMap;
  onDecide: (id: string, decision: "accept" | "edit" | "reject") => void;
  onEdit: (id: string, value: string) => void;
  onReason: (id: string, value: string) => void;
}

function CardHeader({ eyebrow, confidence, decision, help }: { eyebrow: string; confidence: number; decision: "accept" | "edit" | "reject" | undefined; help?: string }) {
  return (
    <header className="ci-rq-header">
      <div>
        <span className="ci-eyebrow">{eyebrow}</span>
        <span className="ci-confidence" data-level={confidenceLabel(confidence).toLowerCase()} title={help}>{confidenceLabel(confidence)} confidence · {confidence}%</span>
      </div>
      <DecisionBadge decision={decision} />
    </header>
  );
}

export function EventCandidateCard({ candidate, pending, decisions, edits, reasons, onDecide, onEdit, onReason }: ItemState & {
  candidate: CiEventCandidate;
}) {
  const when = candidate.datePrecision === "month" ? candidate.eventDate.slice(0, 7) : candidate.eventDate;
  const decision = decisions[candidate.id];
  return (
    <article className="ci-review-card ci-fact-card ci-rq-card" data-review-item={candidate.id} data-decision={decision ?? "none"} tabIndex={-1}>
      <CardHeader eyebrow={`Event · ${candidate.eventType.replaceAll("_", " ")} · ${when}`} confidence={candidate.confidence} decision={decision} />
      <section className="ci-rq-section">
        <h4>You are confirming</h4>
        <EditableStatement
          id={candidate.id}
          label="Edit event description"
          editing={decision === "edit"}
          value={edits[candidate.id]}
          fallback={candidate.description}
          onChange={onEdit}
        />
        {candidate.context ? <p className="ci-form-help">{candidate.context}</p> : null}
        <p className="ci-why"><strong>Why it was suggested:</strong> {candidate.rationale}</p>
      </section>
      <section className="ci-rq-section">
        <h4>What it changes</h4>
        <div className="ci-timeline-preview">
          <time>{when}</time>
          <span>{edits[candidate.id] && decision === "edit" ? edits[candidate.id] : candidate.description}</span>
        </div>
        <p className="ci-form-help">Preview of the new timeline entry.</p>
      </section>
      <section className="ci-rq-section">
        <h4>Evidence behind it</h4>
        <EvidenceReferenceList references={candidate.evidenceReferences} />
      </section>
      <footer className="ci-rq-decide">
        <DecisionButtons id={candidate.id} value={decision} disabled={pending} onChange={onDecide} />
        <RejectionReason id={candidate.id} decision={decision} value={reasons[candidate.id]} onChange={onReason} />
        <OutcomeLine outcome={eventOutcome({ decision, when })} />
      </footer>
    </article>
  );
}

export function SignalCandidateCard({ candidate, pending, decisions, edits, reasons, onDecide, onEdit, onReason, match, onMatch }: ItemState & {
  candidate: CiSignalCandidate;
  match?: "same" | "new";
  onMatch?: (id: string, value: "same" | "new") => void;
}) {
  const decision = decisions[candidate.id];
  const hasMatch = Boolean(candidate.matchesSignalId);
  const incomingText = decision === "edit" && edits[candidate.id] !== undefined ? edits[candidate.id]! : candidate.statement;
  const diff = hasMatch && candidate.matchesStatement ? diffWords(candidate.matchesStatement, incomingText) : null;
  const identical = Boolean(diff && diff.before.every((part) => part.kind === "same") && diff.after.every((part) => part.kind === "same"));
  const answerable = decision === "accept" || decision === "edit";
  return (
    <article className="ci-review-card ci-fact-card ci-rq-card" data-review-item={candidate.id} data-decision={decision ?? "none"} tabIndex={-1}>
      <CardHeader
        eyebrow={`${hasMatch ? "Possible repeat of a signal you have" : "New signal"} · ${CLAIM_TYPE_LABELS[candidate.claimType]}`}
        confidence={candidate.confidence}
        decision={decision}
        help={CLAIM_TYPE_HELP[candidate.claimType]}
      />
      <section className="ci-rq-section">
        <h4>You are confirming</h4>
        <EditableStatement
          id={candidate.id}
          label="Edit signal statement"
          editing={decision === "edit"}
          value={edits[candidate.id]}
          fallback={candidate.statement}
          onChange={onEdit}
        />
        {candidate.relations.length ? (
          <p className="ci-tag-line">
            {candidate.relations.map((relation) => <span key={`${relation.relationType}:${relation.value}`}>{relation.relationType.replaceAll("_", " ")}: {relation.value}</span>)}
          </p>
        ) : null}
        <p className="ci-why"><strong>Why it was suggested:</strong> {candidate.rationale} <em>{CLAIM_TYPE_HELP[candidate.claimType]}</em></p>
      </section>
      <section className="ci-rq-section" aria-label="What it changes">
        <h4>What it changes</h4>
        {hasMatch ? (
          <>
            <div className="ci-compare" role="group" aria-label="Existing signal compared with the incoming one">
              <div>
                <span className="ci-eyebrow">Already in your picture</span>
                {diff ? <DiffText parts={diff.before} side="existing" /> : <p>{candidate.matchesStatement ?? candidate.matchesSignalId}</p>}
              </div>
              <div>
                <span className="ci-eyebrow">Incoming</span>
                {diff ? <DiffText parts={diff.after} side="incoming" /> : <p>{incomingText}</p>}
              </div>
            </div>
            <p className="ci-form-help">{identical ? "Same wording; only the evidence differs." : "Highlighted words differ between the two."}</p>
            <div className="ci-match-choice" role="group" aria-label="Same as existing signal?">
              <strong>If you accept, is this the same signal?</strong>
              <div className="ci-form-footer">
                <button type="button" className={`button ${match === "same" ? "primary" : "secondary"}`} aria-pressed={match === "same"} disabled={pending || !answerable} onClick={() => onMatch?.(candidate.id, "same")}>
                  Yes, same signal
                </button>
                <button type="button" className={`button ${match === "new" ? "primary" : "secondary"}`} aria-pressed={match === "new"} disabled={pending || !answerable} onClick={() => onMatch?.(candidate.id, "new")}>
                  No, separate signal
                </button>
              </div>
              {!answerable ? <span className="ci-form-help">{decision === "reject" ? "Not needed: you are rejecting this suggestion." : "Choose Accept or Edit below first."}</span> : null}
            </div>
          </>
        ) : (
          <p className="ci-form-help">No similar signal exists for this company yet, so accepting it adds a new one.</p>
        )}
      </section>
      <section className="ci-rq-section">
        <h4>Evidence behind it</h4>
        <EvidenceReferenceList references={candidate.evidenceReferences} />
      </section>
      <footer className="ci-rq-decide">
        <DecisionButtons id={candidate.id} value={decision} disabled={pending} onChange={onDecide} />
        <RejectionReason id={candidate.id} decision={decision} value={reasons[candidate.id]} onChange={onReason} />
        <OutcomeLine outcome={signalOutcome({ decision, hasMatch, match })} />
      </footer>
    </article>
  );
}
