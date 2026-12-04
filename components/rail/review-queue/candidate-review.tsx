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
  describeBlocking,
  describeTally,
  eventOutcome,
  itemStatus,
  nextOpenItem,
  signalOutcome,
  tallyDecisions,
  type ReviewItemStatus,
} from "../../../lib/competitive-intelligence/review-outcome";
import { diffWords } from "../../../lib/text-diff";
import { StatusMessage, useApiAction } from "../../competitive-intelligence-actions";
import type { ToastAction } from "../toast";
import {
  DecisionButtons,
  DiffText,
  EditableStatement,
  EvidenceReferenceList,
  RejectionReason,
  ReviewItemShell,
  ReviewToolbar,
  SettledLine,
  scrollToItem,
  scrollToNextReview,
  useDecisionState,
  useReviewFocus,
} from "./shared";

type CandidateGroup = Extract<CiProfileReviewGroup, { kind: "event" | "signal" }>;
type MatchMap = Record<string, "same" | "new" | "update" | undefined>;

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

/**
 * Event and signal candidate sets, reviewed one card at a time: every item is a row, the
 * one being decided is open, and settling it opens the next. The sticky bar on top says
 * what is still missing and holds the only Apply button.
 */
export function CandidateSetReview({ company, review, position }: { company: CiCompany; review: CandidateGroup; position?: { index: number; total: number } }) {
  const { act, pending, message, tone } = useApiAction();
  const state = useDecisionState();
  const [matches, setMatches] = useState<MatchMap>({});
  const focus = useReviewFocus();
  const { openId, setOpenId } = focus;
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
  const statuses = Object.fromEntries(ids.map((id) => [id, itemStatus({
    decision: state.decisions[id],
    reason: state.reasons[id],
    needsMatch: needsMatch.has(id),
    match: matches[id],
  })])) as Record<string, ReviewItemStatus>;
  const current = openId === undefined ? blocking[0] ?? null : openId;
  const recommended = items.filter((item) => item.confidence >= 80 && !state.decisions[item.id]).map((item) => item.id);
  const defaults = Object.fromEntries(items.map((item) => [
    item.id,
    "statement" in item ? item.statement : item.description,
  ]));
  const noun = review.kind === "event" ? "event" : "signal";
  const title = review.kind === "event" ? "Event candidates" : "Signal candidates";
  const destination = review.kind === "event"
    ? { label: "See the timeline", href: `/context?tab=timeline&scope=${company.id}` }
    : { label: "See accepted signals", href: `/exploration?tab=signals&scope=${company.id}` };

  /** Open the next item that still needs something once `id` is settled; stay put otherwise. */
  function settle(id: string, next: { decisions?: DecisionMapLike; reasons?: Record<string, string | undefined>; matches?: MatchMap }) {
    const open = blockingItems({
      ids,
      decisions: next.decisions ?? state.decisions,
      reasons: next.reasons ?? state.reasons,
      needsMatch,
      matches: next.matches ?? matches,
    });
    focus.advance(ids, open, id);
  }
  function decide(id: string, decision: "accept" | "edit" | "reject") {
    state.decide(id, decision);
    // Editing keeps the card open until the reviewer says the wording is done.
    if (decision === "edit") setOpenId(id);
    else settle(id, { decisions: { ...state.decisions, [id]: decision } });
  }
  function giveReason(id: string, value: string) {
    state.reason(id, value);
    settle(id, { reasons: { ...state.reasons, [id]: value } });
  }
  function answerMatch(id: string, value: "same" | "new" | "update") {
    const next = { ...matches, [id]: value };
    setMatches(next);
    if (state.decisions[id] === "edit") setOpenId(id);
    else settle(id, { matches: next });
  }
  function submit() {
    const summary = describeTally(tally);
    void act(
      reviewEndpoint(company.id, review),
      { decisions: buildDecisionList(ids, { decisions: state.decisions, edits: state.edits, reasons: state.reasons, defaults, matches }) },
      {
        success: `${review.kind === "event" ? "Events" : "Signals"} reviewed: ${summary}.${tally.accept + tally.edit ? ` ${review.kind === "event" ? "They are on the timeline" : "They are in Exploration → Signals"}.` : ""}${tally.reject ? ` Rejected: not ${review.kind === "event" ? "on the timeline" : "added"}; the decisions are kept in history.` : ""}`,
        onSuccess: () => scrollToNextReview(ids),
        toastAction: (): ToastAction => {
          const others = [...document.querySelectorAll<HTMLElement>("[data-review-item]")].filter((element) => !ids.includes(element.dataset.reviewItem ?? ""));
          if (others.length) return { label: "Next review item", onClick: () => scrollToItem(others[0].dataset.reviewItem) };
          return tally.accept + tally.edit ? destination : { label: "Back to company", href: `/competitive-intelligence/companies/${company.id}` };
        },
      },
    );
  }
  return (
    <div className="ci-review-list ci-rq-group" role="group" aria-label={`${title} ${review.source.id}`}>
      <ReviewToolbar
        eyebrow={`${position && position.total > 1 ? `Set ${position.index} of ${position.total} · ` : ""}${title}`}
        total={ids.length}
        blockingCount={blocking.length}
        missing={describeBlocking(Object.values(statuses))}
        tally={tally}
        recommended={recommended.length}
        pending={pending}
        onAcceptRecommended={() => { state.acceptAll(recommended); setOpenId(undefined); }}
        onNext={() => focus.goTo(nextOpenItem(ids, blocking, current ?? ""))}
        onApply={submit}
      >
        <StatusMessage message={message} tone={tone} />
      </ReviewToolbar>
      {items.map((item) => {
        const shared = {
          open: current === item.id,
          status: statuses[item.id],
          pending,
          decision: state.decisions[item.id],
          edited: state.edits[item.id],
          reason: state.reasons[item.id],
          onOpen: () => setOpenId(current === item.id ? null : item.id),
          onDecide: decide,
          onEdit: state.edit,
          onReason: giveReason,
          onDone: () => settle(item.id, {}),
        };
        return review.kind === "event"
          ? <EventCandidateCard key={item.id} candidate={item as CiEventCandidate} {...shared} />
          : <SignalCandidateCard key={item.id} candidate={item as CiSignalCandidate} {...shared} match={matches[item.id]} onMatch={answerMatch} />;
      })}
      {complete ? (
        <div className="ci-apply-bar">
          <div>
            <strong>All {ids.length} {noun} candidates decided</strong>
            <span>{tally.accept} accept · {tally.edit} edit · {tally.reject} reject. Open any row to change it before you apply.</span>
          </div>
          <div className="ci-form-footer">
            <button type="button" className="button primary" disabled={pending} onClick={submit}>{pending ? "Applying…" : `Apply ${ids.length} decision${ids.length === 1 ? "" : "s"}`}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type DecisionMapLike = Record<string, "accept" | "edit" | "reject" | undefined>;

interface ItemState {
  open: boolean;
  status: ReviewItemStatus;
  pending: boolean;
  decision: "accept" | "edit" | "reject" | undefined;
  edited: string | undefined;
  reason: string | undefined;
  onOpen: () => void;
  onDecide: (id: string, decision: "accept" | "edit" | "reject") => void;
  onEdit: (id: string, value: string) => void;
  onReason: (id: string, value: string) => void;
  /** Close a finished card (used after editing) and move to the next open item. */
  onDone: () => void;
}

export function EventCandidateCard({ candidate, open, status, pending, decision, edited, reason, onOpen, onDecide, onEdit, onReason, onDone }: ItemState & {
  candidate: CiEventCandidate;
}) {
  const when = candidate.datePrecision === "month" ? candidate.eventDate.slice(0, 7) : candidate.eventDate;
  const text = decision === "edit" && edited ? edited : candidate.description;
  const outcome = eventOutcome({ decision, when });
  return (
    <ReviewItemShell
      id={candidate.id}
      open={open}
      status={status}
      decision={decision}
      eyebrow={`Event · ${candidate.eventType.replaceAll("_", " ")} · ${when}`}
      confidence={candidate.confidence}
      summary={text}
      outcome={outcome}
      onOpen={onOpen}
    >
      <section className="ci-rq-section">
        <EditableStatement
          id={candidate.id}
          label="Edit event description"
          editing={decision === "edit"}
          value={edited}
          fallback={candidate.description}
          onChange={onEdit}
        />
        {candidate.context ? <p className="ci-form-help">{candidate.context}</p> : null}
        {candidate.relation === "update" ? <p className="ci-form-help"><strong>Update:</strong> a similar event is already stored with a different date. Accept it to keep both, or reject it if this is the same event restated.</p> : null}
        <p className="ci-why"><strong>Why it was suggested:</strong> {candidate.rationale}</p>
      </section>
      <section className="ci-rq-section">
        <h4>How it will look on the timeline</h4>
        <div className="ci-timeline-preview">
          <time>{when}</time>
          <span>{text}</span>
        </div>
      </section>
      <section className="ci-rq-section">
        <h4>Evidence</h4>
        <EvidenceReferenceList references={candidate.evidenceReferences} showFirst={1} />
      </section>
      <footer className="ci-rq-decide">
        <h4>Your decision</h4>
        <DecisionButtons id={candidate.id} value={decision} disabled={pending} onChange={onDecide} />
        <RejectionReason id={candidate.id} decision={decision} value={reason} onChange={onReason} />
        <SettledLine status={status} decision={decision} outcome={outcome} onDone={onDone} />
      </footer>
    </ReviewItemShell>
  );
}

export function SignalCandidateCard({ candidate, open, status, pending, decision, edited, reason, onOpen, onDecide, onEdit, onReason, onDone, match, onMatch }: ItemState & {
  candidate: CiSignalCandidate;
  match?: "same" | "new" | "update";
  onMatch?: (id: string, value: "same" | "new" | "update") => void;
}) {
  const hasMatch = Boolean(candidate.matchesSignalId);
  const incomingText = decision === "edit" && edited !== undefined ? edited : candidate.statement;
  const diff = hasMatch && candidate.matchesStatement ? diffWords(candidate.matchesStatement, incomingText) : null;
  const identical = Boolean(diff && diff.before.every((part) => part.kind === "same") && diff.after.every((part) => part.kind === "same"));
  const answerable = decision === "accept" || decision === "edit";
  const outcome = signalOutcome({ decision, hasMatch, match });
  return (
    <ReviewItemShell
      id={candidate.id}
      open={open}
      status={status}
      decision={decision}
      eyebrow={`${hasMatch ? "Possible repeat of a signal you have" : "New signal"} · ${CLAIM_TYPE_LABELS[candidate.claimType]}`}
      confidence={candidate.confidence}
      help={CLAIM_TYPE_HELP[candidate.claimType]}
      summary={incomingText}
      outcome={outcome}
      onOpen={onOpen}
    >
      <section className="ci-rq-section">
        <EditableStatement
          id={candidate.id}
          label="Edit signal statement"
          editing={decision === "edit"}
          value={edited}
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
      {hasMatch ? (
        <section className="ci-rq-section" aria-label="Compared with the signal you already have">
          <h4>Compared with the signal you already have</h4>
          <div className="ci-compare" role="group" aria-label="Existing signal compared with the suggested one">
            <div>
              <span className="ci-eyebrow">You already have</span>
              {diff ? <DiffText parts={diff.before} side="existing" /> : <p>{candidate.matchesStatement ?? candidate.matchesSignalId}</p>}
            </div>
            <div>
              <span className="ci-eyebrow">Suggested now</span>
              {diff ? <DiffText parts={diff.after} side="incoming" /> : <p>{incomingText}</p>}
            </div>
          </div>
          <p className="ci-form-help">{identical ? "Same wording; only the evidence differs." : "Highlighted words differ between the two."}</p>
        </section>
      ) : null}
      <section className="ci-rq-section">
        <h4>Evidence</h4>
        <EvidenceReferenceList references={candidate.evidenceReferences} showFirst={1} />
      </section>
      <footer className="ci-rq-decide">
        <h4>{hasMatch ? "1 · Your decision" : "Your decision"}</h4>
        <DecisionButtons id={candidate.id} value={decision} disabled={pending} onChange={onDecide} />
        <RejectionReason id={candidate.id} decision={decision} value={reason} onChange={onReason} />
        {hasMatch && answerable ? (
          <div className="ci-match-choice" role="group" aria-label="Same as the existing signal?" data-answered={match ? true : undefined}>
            <h4>2 · Is it the same signal as the one you already have?</h4>
            <div className="ci-feedback-choice ci-decision-choice">
              {identical ? null : (
                <button type="button" className={match === "update" ? "active" : ""} aria-pressed={match === "update"} disabled={pending} onClick={() => onMatch?.(candidate.id, "update")}>
                  <span>Yes, same signal, add the new detail</span>
                  <small>Update its wording and add this evidence</small>
                </button>
              )}
              <button type="button" className={match === "same" ? "active" : ""} aria-pressed={match === "same"} disabled={pending} onClick={() => onMatch?.(candidate.id, "same")}>
                <span>{identical ? "Yes, same signal" : "Yes, same signal, keep its wording"}</span>
                <small>Add this evidence to it</small>
              </button>
              <button type="button" className={match === "new" ? "active" : ""} aria-pressed={match === "new"} disabled={pending} onClick={() => onMatch?.(candidate.id, "new")}>
                <span>No, separate signal</span>
                <small>Save it as a new one</small>
              </button>
            </div>
          </div>
        ) : null}
        <SettledLine status={status} decision={decision} outcome={outcome} onDone={onDone} />
      </footer>
    </ReviewItemShell>
  );
}
