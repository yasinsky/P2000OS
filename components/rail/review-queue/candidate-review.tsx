"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  type ReviewOutcome,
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
 * Event and signal candidate sets, reviewed one card at a time: every item is a row, the
 * one being decided is open, and settling it opens the next. The sticky bar on top says
 * what is still missing and holds the only Apply button.
 */
export function CandidateSetReview({ company, review, position }: { company: CiCompany; review: CandidateGroup; position?: { index: number; total: number } }) {
  const { act, pending, message, tone } = useApiAction();
  const state = useDecisionState();
  const [matches, setMatches] = useState<MatchMap>({});
  // undefined: follow the first item that still needs something. null: every row closed.
  const [openId, setOpenId] = useState<string | null | undefined>(undefined);
  const items = review.source.items.filter((item) => item.status === "proposed");
  const ids = items.map((item) => item.id);
  const needsMatch = useMemo(
    () => new Set(items.filter((item): item is CiSignalCandidate => "statement" in item && Boolean(item.matchesSignalId)).map((item) => item.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [review.source.items],
  );
  // The card opened after a decision is taller than the row it replaces: once it has
  // rendered, bring its top under the sticky bar.
  const scrollTarget = useRef<string | null>(null);
  useEffect(() => {
    if (!scrollTarget.current) return;
    scrollToItem(scrollTarget.current);
    scrollTarget.current = null;
  }, [openId]);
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
    if (open.includes(id)) return setOpenId(id);
    const following = nextOpenItem(ids, open, id);
    // Nothing left to decide: show the whole set again, right under the Apply bar.
    scrollTarget.current = following ?? ids[0] ?? null;
    setOpenId(following);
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
  function answerMatch(id: string, value: "same" | "new") {
    const next = { ...matches, [id]: value };
    setMatches(next);
    if (state.decisions[id] === "edit") setOpenId(id);
    else settle(id, { matches: next });
  }
  function goTo(id: string | undefined) {
    if (!id) return;
    scrollTarget.current = id;
    setOpenId(id);
    if (id === openId) scrollToItem(id);
  }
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
  const applyLabel = pending ? "Applying…" : `Apply ${ids.length} decision${ids.length === 1 ? "" : "s"}`;
  const applyButton = (
    <button type="button" className="button primary" disabled={pending || !complete} onClick={submit} title={complete ? undefined : "Decide on every item first"}>
      {applyLabel}
    </button>
  );
  return (
    <div className="ci-review-list ci-rq-group" role="group" aria-label={`${title} ${review.source.id}`}>
      <div className="ci-review-toolbar ci-review-toolbar--progress" data-complete={complete || undefined}>
        <div>
          <span className="ci-eyebrow">
            {position && position.total > 1 ? `Set ${position.index} of ${position.total} · ` : ""}{title}
          </span>
          <strong aria-live="polite">
            {complete ? `All ${ids.length} decided. Apply to save them.` : `${ids.length - blocking.length} of ${ids.length} decided`}
          </strong>
          <span>
            {complete
              ? `${tally.accept} accept · ${tally.edit} edit · ${tally.reject} reject. Nothing is saved until you apply; evidence is never changed.`
              : `${describeBlocking(Object.values(statuses))}. Nothing is saved until you apply.`}
          </span>
          <progress className="ci-review-progress" max={ids.length} value={ids.length - blocking.length} aria-label="Review progress" />
        </div>
        <div className="ci-form-footer">
          {recommended.length ? (
            <button
              type="button"
              className="button quiet"
              disabled={pending}
              title="Marks every undecided item at 80% confidence or more as accepted. You can still change each one."
              onClick={() => { state.acceptAll(recommended); setOpenId(undefined); }}
            >
              Accept {recommended.length} at 80%+
            </button>
          ) : null}
          {!complete ? (
            <button type="button" className="button secondary" onClick={() => goTo(nextOpenItem(ids, blocking, current ?? "") ?? undefined)}>
              Next open item
            </button>
          ) : null}
          {applyButton}
        </div>
        <StatusMessage message={message} tone={tone} />
      </div>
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
          <div className="ci-form-footer">{applyButton}</div>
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

/**
 * One queue item. Closed, it is a single row: what it says and where it stands. Open, it
 * reads top to bottom in the order you act: the suggestion, the evidence, then the decision.
 */
function ReviewItemShell({ id, open, status, decision, eyebrow, confidence, help, summary, outcome, onOpen, children }: {
  id: string;
  open: boolean;
  status: ReviewItemStatus;
  decision: "accept" | "edit" | "reject" | undefined;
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

/** What the decision will do, plus a way out of the card once it needs nothing more. */
function SettledLine({ status, decision, outcome, onDone }: { status: ReviewItemStatus; decision: "accept" | "edit" | "reject" | undefined; outcome: ReviewOutcome; onDone: () => void }) {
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

export function SignalCandidateCard({ candidate, open, status, pending, decision, edited, reason, onOpen, onDecide, onEdit, onReason, onDone, match, onMatch }: ItemState & {
  candidate: CiSignalCandidate;
  match?: "same" | "new";
  onMatch?: (id: string, value: "same" | "new") => void;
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
              <button type="button" className={match === "same" ? "active" : ""} aria-pressed={match === "same"} disabled={pending} onClick={() => onMatch?.(candidate.id, "same")}>
                <span>Yes, same signal</span>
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
