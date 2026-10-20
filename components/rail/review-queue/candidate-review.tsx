"use client";

import { useState } from "react";
import type {
  CiCompany,
  CiEventCandidate,
  CiSignalCandidate,
} from "../../../lib/competitive-intelligence/types";
import {
  buildDecisionList,
  isDecisionListComplete,
  reviewEndpoint,
  type CiProfileReviewGroup,
} from "../../../lib/competitive-intelligence/profile-review-queue";
import { StatusMessage, useApiAction } from "../../competitive-intelligence-actions";
import {
  DecisionButtons,
  EditableStatement,
  EvidenceReferenceList,
  RejectionReason,
  useDecisionState,
  type DecisionMap,
  type TextMap,
} from "./shared";

type CandidateGroup = Extract<CiProfileReviewGroup, { kind: "event" | "signal" }>;

const CLAIM_TYPE_LABELS: Record<CiSignalCandidate["claimType"], string> = {
  1: "verifiable fact",
  2: "self-description",
  3: "third-party experience",
  4: "opinion",
};

/**
 * Event and signal candidate sets. Items are rendered by kind; the decision list,
 * completeness rule and Apply call are the same as for profile reviews.
 */
export function CandidateSetReview({ company, review }: { company: CiCompany; review: CandidateGroup }) {
  const { act, pending, message, tone } = useApiAction();
  const state = useDecisionState();
  const [matches, setMatches] = useState<Record<string, "same" | "new" | undefined>>({});
  const items = review.source.items.filter((item) => item.status === "proposed");
  if (!items.length) return null;
  const ids = items.map((item) => item.id);
  const complete = isDecisionListComplete(ids, state.decisions, state.reasons);
  const defaults = Object.fromEntries(items.map((item) => [
    item.id,
    "statement" in item ? item.statement : item.description,
  ]));
  const title = review.kind === "event" ? "Event candidates" : "Signal candidates";
  function submit() {
    void act(
      reviewEndpoint(company.id, review),
      { decisions: buildDecisionList(ids, { decisions: state.decisions, edits: state.edits, reasons: state.reasons, defaults, matches }) },
      { success: review.kind === "event" ? "Events reviewed; accepted ones are on the timeline." : "Signals reviewed; accepted ones are in Exploration → Signals." },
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
      <div className="ci-review-toolbar">
        <div>
          <strong>{review.kind === "event" ? "Dated from evidence" : "Statements with context"}</strong>
          <span>{items.length} ranked by confidence</span>
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={pending}
          onClick={() => state.acceptAll(items.filter((item) => item.confidence >= 80).map((item) => item.id))}
        >
          Accept recommended (80%+)
        </button>
      </div>
      {review.kind === "event"
        ? review.source.items.filter((item) => item.status === "proposed").map((item) => (
            <EventCandidateCard key={item.id} candidate={item} {...itemState} />
          ))
        : review.source.items.filter((item) => item.status === "proposed").map((item) => (
            <SignalCandidateCard key={item.id} candidate={item} {...itemState} match={matches[item.id]} onMatch={(id, value) => setMatches((current) => ({ ...current, [id]: value }))} />
          ))}
      <div className="ci-form-footer">
        <button type="button" className="button primary" disabled={pending || !complete} onClick={submit}>
          {pending ? "Applying…" : "Apply review"}
        </button>
        {!complete ? <span className="ci-form-help">Review every item in this set first.</span> : null}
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

export function EventCandidateCard({ candidate, pending, decisions, edits, reasons, onDecide, onEdit, onReason }: ItemState & {
  candidate: CiEventCandidate;
}) {
  const when = candidate.datePrecision === "month" ? candidate.eventDate.slice(0, 7) : candidate.eventDate;
  return (
    <article className="ci-review-card ci-fact-card">
      <div className="ci-review-heading">
        <div>
          <span>{candidate.eventType.replaceAll("_", " ")} · {when}</span>
          <strong>{candidate.confidence}% confidence</strong>
        </div>
        <p>{candidate.rationale}</p>
      </div>
      <EditableStatement
        id={candidate.id}
        label="Edit event description"
        editing={decisions[candidate.id] === "edit"}
        value={edits[candidate.id]}
        fallback={candidate.description}
        onChange={onEdit}
      />
      {candidate.context ? <p className="ci-form-help">{candidate.context}</p> : null}
      <EvidenceReferenceList references={candidate.evidenceReferences} storedLabel="Stored evidence" originalLabel="Original source ↗" />
      <DecisionButtons id={candidate.id} value={decisions[candidate.id]} disabled={pending} onChange={onDecide} />
      <RejectionReason id={candidate.id} decision={decisions[candidate.id]} value={reasons[candidate.id]} onChange={onReason} />
    </article>
  );
}

export function SignalCandidateCard({ candidate, pending, decisions, edits, reasons, onDecide, onEdit, onReason, match, onMatch }: ItemState & {
  candidate: CiSignalCandidate;
  match?: "same" | "new";
  onMatch?: (id: string, value: "same" | "new") => void;
}) {
  return (
    <article className="ci-review-card ci-fact-card">
      <div className="ci-review-heading">
        <div>
          <span>signal · claim type {candidate.claimType} ({CLAIM_TYPE_LABELS[candidate.claimType]})</span>
          <strong>{candidate.confidence}% confidence</strong>
        </div>
        <p>{candidate.rationale}</p>
      </div>
      <EditableStatement
        id={candidate.id}
        label="Edit signal statement"
        editing={decisions[candidate.id] === "edit"}
        value={edits[candidate.id]}
        fallback={candidate.statement}
        onChange={onEdit}
      />
      {candidate.relations.length ? (
        <p className="ci-form-help">
          {candidate.relations.map((relation) => `${relation.relationType.replaceAll("_", " ")}: ${relation.value}`).join(" · ")}
        </p>
      ) : null}
      {candidate.matchesSignalId ? (
        <div className="ci-form-help" role="group" aria-label="Same as existing signal?">
          <strong>Same as existing signal?</strong>{" "}
          {candidate.matchesStatement ? <>“{candidate.matchesStatement}”</> : candidate.matchesSignalId}
          <div className="ci-form-footer">
            <button type="button" className={`button ${match === "same" ? "primary" : "secondary"}`} aria-pressed={match === "same"} disabled={pending} onClick={() => onMatch?.(candidate.id, "same")}>
              Confirm: same signal
            </button>
            <button type="button" className={`button ${match === "new" ? "primary" : "secondary"}`} aria-pressed={match === "new"} disabled={pending} onClick={() => onMatch?.(candidate.id, "new")}>
              New signal
            </button>
          </div>
          <span>Confirming adds this evidence as an occurrence of the existing signal when you accept; nothing new is created.</span>
        </div>
      ) : null}
      <EvidenceReferenceList references={candidate.evidenceReferences} storedLabel="Stored evidence" originalLabel="Original source ↗" />
      <DecisionButtons id={candidate.id} value={decisions[candidate.id]} disabled={pending} onChange={onDecide} />
      <RejectionReason id={candidate.id} decision={decisions[candidate.id]} value={reasons[candidate.id]} onChange={onReason} />
    </article>
  );
}
