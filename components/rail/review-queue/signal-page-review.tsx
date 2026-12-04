"use client";

import { useMemo, useState } from "react";
import type { CiCompany, CiSignalCandidate } from "../../../lib/competitive-intelligence/types";
import type { CiProfileReviewGroup } from "../../../lib/competitive-intelligence/profile-review-queue";
import { applyGroupChoice, decisionListsBySet, groupByPage, GROUP_CAP, type GroupChoice, type SignalPageGroup } from "../../../lib/competitive-intelligence/signal-page-groups";
import { blockingItems, describeBlocking, describeTally, itemStatus, tallyDecisions, type ReviewItemStatus } from "../../../lib/competitive-intelligence/review-outcome";
import { StatusMessage, useApiAction } from "../../competitive-intelligence-actions";
import { SignalCandidateCard } from "./candidate-review";
import { ReviewToolbar, scrollToItem, useDecisionState } from "./shared";

type SignalReview = Extract<CiProfileReviewGroup, { kind: "signal" }>;
type MatchMap = Record<string, "same" | "new" | "update" | undefined>;

/**
 * Every waiting signal of a company in one list, grouped by the page it came from. The strongest few of each page are
 * shown first, one choice settles a whole page, and every candidate still gets an explicit decision before Apply.
 * Each review set is applied as if it were reviewed on its own.
 */
export function SignalPageReview({ company, reviews }: { company: CiCompany; reviews: SignalReview[] }) {
  const { act, pending, message, tone } = useApiAction();
  const state = useDecisionState();
  const [matches, setMatches] = useState<MatchMap>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const sets = useMemo(() => reviews.map((review) => review.source), [reviews]);
  const groups = useMemo(() => groupByPage(sets), [sets]);
  const items = useMemo(() => groups.flatMap((group) => group.items.map((entry) => entry.candidate)), [groups]);
  const ids = items.map((item) => item.id);
  const needsMatch = useMemo(() => new Set(items.filter((item) => Boolean(item.matchesSignalId)).map((item) => item.id)), [items]);
  if (!items.length) return null;

  const tally = tallyDecisions(ids, state.decisions);
  const blocking = blockingItems({ ids, decisions: state.decisions, reasons: state.reasons, needsMatch, matches });
  const complete = blocking.length === 0;
  const statusOf = (id: string): ReviewItemStatus => itemStatus({ decision: state.decisions[id], reason: state.reasons[id], needsMatch: needsMatch.has(id), match: matches[id] });
  const statuses = ids.map(statusOf);
  const recommended = items.filter((item) => item.confidence >= 80 && !state.decisions[item.id]).map((item) => item.id);

  function choose(group: SignalPageGroup, choice: GroupChoice) {
    const result = applyGroupChoice(group, choice);
    for (const [id, decision] of Object.entries(result.decisions)) state.decide(id, decision);
    for (const [id, reason] of Object.entries(result.reasons)) state.reason(id, reason);
    setMatches((current) => ({ ...current, ...result.matches }));
    setOpenId(null);
  }
  function decide(id: string, decision: "accept" | "edit" | "reject") {
    state.decide(id, decision);
    if (decision === "edit") setOpenId(id);
  }
  function submit() {
    const lists = decisionListsBySet(sets, { decisions: state.decisions, edits: state.edits, reasons: state.reasons, matches });
    void act(
      `/api/v1/competitive-intelligence/companies/${company.id}/signal-candidates/review`,
      { sets: lists },
      { success: `Signals reviewed: ${describeTally(tally)}. Accepted ones are in Exploration → Signals.${tally.reject ? " Rejected: not added; the decisions are kept in history." : ""}` },
    );
  }
  const card = (candidate: CiSignalCandidate) => (
    <SignalCandidateCard
      key={candidate.id}
      candidate={candidate}
      open={openId === candidate.id}
      status={statusOf(candidate.id)}
      pending={pending}
      decision={state.decisions[candidate.id]}
      edited={state.edits[candidate.id]}
      reason={state.reasons[candidate.id]}
      onOpen={() => setOpenId(openId === candidate.id ? null : candidate.id)}
      onDecide={decide}
      onEdit={state.edit}
      onReason={state.reason}
      onDone={() => setOpenId(null)}
      match={matches[candidate.id]}
      onMatch={(id, value) => setMatches((current) => ({ ...current, [id]: value }))}
    />
  );

  return (
    <div className="ci-review-list ci-rq-group" role="group" aria-label="Signal candidates by page">
      <ReviewToolbar
        eyebrow={`Signal candidates · ${items.length} from ${groups.length} page${groups.length === 1 ? "" : "s"}`}
        total={ids.length}
        blockingCount={blocking.length}
        missing={describeBlocking(statuses)}
        tally={tally}
        recommended={recommended.length}
        pending={pending}
        onAcceptRecommended={() => { state.acceptAll(recommended); setOpenId(null); }}
        onNext={() => { setOpenId(blocking[0] ?? null); if (blocking[0]) scrollToItem(blocking[0]); }}
        onApply={submit}
      >
        <StatusMessage message={message} tone={tone} />
      </ReviewToolbar>
      {groups.map((group) => {
        const shown = group.items.slice(0, GROUP_CAP);
        const hidden = group.items.slice(GROUP_CAP);
        const open = expanded.has(group.key);
        const decidedHidden = hidden.filter((entry) => state.decisions[entry.candidate.id]).length;
        return (
          <section key={group.key} className="ci-page-group" aria-label={group.label}>
            <header className="ci-page-group-head">
              <div>
                <h3>{group.label}</h3>
                <p>{group.items.length} candidate{group.items.length === 1 ? "" : "s"}, newest first{hidden.length ? `. The top ${GROUP_CAP} are shown.` : "."}</p>
              </div>
              <div className="ci-page-group-actions" role="group" aria-label={`Decide all candidates from ${group.label}`}>
                <button type="button" className="button" disabled={pending} onClick={() => choose(group, "accept_all")}>Accept all {group.items.length}</button>
                {hidden.length ? <button type="button" className="button" disabled={pending} onClick={() => choose(group, "top_reject_rest")}>Accept top {GROUP_CAP}, reject the rest</button> : null}
                <button type="button" className="button" disabled={pending} onClick={() => choose(group, "reject_all")}>Reject all</button>
              </div>
            </header>
            {shown.map((entry) => card(entry.candidate))}
            {hidden.length ? (
              <button type="button" className="ci-page-group-more" aria-expanded={open} onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next; })}>
                {open ? "Hide" : "Show"} {hidden.length} more, older or undated{decidedHidden ? ` (${decidedHidden} decided)` : ""}
              </button>
            ) : null}
            {open ? hidden.map((entry) => card(entry.candidate)) : null}
          </section>
        );
      })}
      {complete ? (
        <div className="ci-apply-bar">
          <div>
            <strong>All {ids.length} signal candidates decided</strong>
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
