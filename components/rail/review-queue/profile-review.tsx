"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type {
  CiCompany,
  CiCompanyFieldSuggestion,
  CiCompanyKnowledgeCandidate,
  CiSuggestionMergeMode,
} from "../../../lib/competitive-intelligence/types";
import {
  repeatLabel,
  type SharedCopyDecisions,
  reviewEndpoint,
  type CiProfileReviewGroup,
} from "../../../lib/competitive-intelligence/profile-review-queue";
import {
  StatusMessage,
  displayProfileValue,
  mergeModeEligibleFields,
  useApiAction,
} from "../../competitive-intelligence-actions";
import {
  blockingItems,
  describeBlocking,
  factOutcome,
  fieldOutcome,
  itemStatus,
  nextOpenItem,
  tallyDecisions,
  type ReviewItemStatus,
} from "../../../lib/competitive-intelligence/review-outcome";
import {
  DecisionButtons,
  EditableStatement,
  EvidenceReferenceList,
  RejectionReason,
  ReviewItemShell,
  ReviewToolbar,
  SettledLine,
  scrollToNextReview,
  useDecisionState,
  useReviewFocus,
} from "./shared";

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  websiteUrl: "Website",
  legalEntities: "Legal entities",
  productUrls: "Product pages",
  socialUrls: "Social links",
  notes: "Context",
};

type ProfileGroup = Extract<CiProfileReviewGroup, { kind: "scan" | "proposal" }>;

/** Scan and evidence-proposal reviews: field suggestions plus (for scans) knowledge facts, applied together. */
export function ProfileReview({ company, review, position, repeats = {}, copyKeys = {}, shared = {}, onShare }: { company: CiCompany; review: ProfileGroup; position?: { index: number; total: number }; repeats?: Record<string, number>; copyKeys?: Record<string, string>; shared?: SharedCopyDecisions; onShare?: (key: string, choice: SharedCopyDecisions[string]) => void }) {
  const scan = review.kind === "scan" ? review.source : null;
  const proposal = review.kind === "proposal" ? review.source : null;
  const router = useRouter();
  const { act, pending, message, tone } = useApiAction();
  const suggestions = review.source.suggestions.filter((item) => item.status === "pending");
  const knowledgeCandidates = (scan?.knowledgeCandidates ?? []).filter(
    (item) => item.status === "pending",
  );
  const fields = useDecisionState();
  const [mergeModes, setMergeModes] = useState<Record<string, CiSuggestionMergeMode>>({});
  const knowledge = useDecisionState();
  const [conflicted, setConflicted] = useState(false);
  const focus = useReviewFocus();
  const reviewedCompanyVersion = useRef(company.updatedAt);
  const resetFields = fields.reset;
  const resetKnowledge = knowledge.reset;
  useEffect(() => {
    if (reviewedCompanyVersion.current === company.updatedAt) return;
    reviewedCompanyVersion.current = company.updatedAt;
    resetFields();
    setMergeModes({});
    resetKnowledge();
    setConflicted(false);
  }, [company.updatedAt, resetFields, resetKnowledge]);
  const [shareIds, setShareIds] = useState<Record<string, boolean>>({});
  // Copies of a proposal decided in another set arrive here; a decision made in this set is never overwritten.
  const copyIds = [...knowledgeCandidates.map((item) => item.id), ...suggestions.map((item) => item.id)];
  const knowledgeIdSet = new Set(knowledgeCandidates.map((item) => item.id));
  useEffect(() => {
    for (const id of copyIds) {
      const key = copyKeys[id];
      const choice = key ? shared[key] : undefined;
      if (!choice) continue;
      const state = knowledgeIdSet.has(id) ? knowledge : fields;
      const own = state.decisions[id];
      if (own && own !== choice.decision) continue;
      if (!own) state.decide(id, choice.decision);
      if (choice.decision === "reject" && choice.reason && !state.reasons[id]) state.reason(id, choice.reason);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);
  if (!suggestions.length && !knowledgeCandidates.length) return null;
  const currentValues = company as unknown as Record<string, unknown>;
  // Facts first, then field suggestions: one list, reviewed one card at a time.
  const knowledgeIds = knowledgeCandidates.map((item) => item.id);
  const fieldIds = suggestions.map((item) => item.id);
  const ids = [...knowledgeIds, ...fieldIds];
  const decisions = { ...knowledge.decisions, ...fields.decisions };
  const reasons = { ...knowledge.reasons, ...fields.reasons };
  const blocking = blockingItems({ ids, decisions, reasons });
  const statuses = Object.fromEntries(ids.map((id) => [id, itemStatus({ decision: decisions[id], reason: reasons[id], needsMatch: false, match: undefined })])) as Record<string, ReviewItemStatus>;
  const tally = tallyDecisions(ids, decisions);
  const current = focus.openId === undefined ? blocking[0] ?? null : focus.openId;
  const recommendedFacts = knowledgeCandidates.filter((item) => item.confidence >= 80 && !knowledge.decisions[item.id]).map((item) => item.id);
  const recommendedFields = suggestions.filter((item) => item.confidence >= 80 && !fields.decisions[item.id]).map((item) => item.id);
  const stale = Boolean(proposal && proposal.companyUpdatedAt !== company.updatedAt);
  const offersMergeMode = (id: string) => Boolean(scan) && mergeModeEligibleFields.has(suggestions.find((item) => item.id === id)?.fieldName ?? "");
  const stateFor = (id: string) => (knowledgeIds.includes(id) ? knowledge : fields);

  function decide(id: string, decision: "accept" | "edit" | "reject") {
    stateFor(id).decide(id, decision);
    if (shareIds[id] && copyKeys[id] && decision !== "edit") onShare?.(copyKeys[id]!, { decision });
    // Editing, and choosing between adding and replacing, keep the card open until the reviewer moves on.
    if (decision === "edit" || (decision === "accept" && offersMergeMode(id))) return focus.setOpenId(id);
    focus.advance(ids, blockingItems({ ids, decisions: { ...decisions, [id]: decision }, reasons }), id);
  }
  function giveReason(id: string, value: string) {
    stateFor(id).reason(id, value);
    if (shareIds[id] && copyKeys[id]) onShare?.(copyKeys[id]!, { decision: "reject", reason: value });
    focus.advance(ids, blockingItems({ ids, decisions, reasons: { ...reasons, [id]: value } }), id);
  }
  const itemState = (id: string) => ({
    open: current === id,
    status: statuses[id],
    pending,
    decision: decisions[id],
    reason: reasons[id],
    onOpen: () => focus.setOpenId(current === id ? null : id),
    onDecide: decide,
    onReason: giveReason,
    onDone: () => focus.advance(ids, blocking, id),
    shareCopies: Boolean(shareIds[id]),
    onShareCopies: (value: boolean) => setShareIds((state) => ({ ...state, [id]: value })),
  });
  function submit() {
    void act(
      reviewEndpoint(company.id, review),
      {
        ...(scan ? { companyUpdatedAt: company.updatedAt } : {}),
        decisions: suggestions.map((item) => ({
          suggestionId: item.id,
          decision: fields.decisions[item.id],
          editedValue:
            fields.decisions[item.id] === "edit"
              ? fields.edits[item.id] ?? displayProfileValue(item.suggestedValue)
              : undefined,
          mergeMode:
            scan && fields.decisions[item.id] !== "reject" && mergeModeEligibleFields.has(item.fieldName)
              ? mergeModes[item.id] ?? "add"
              : undefined,
          reasonCode: fields.decisions[item.id] === "reject" ? fields.reasons[item.id] : undefined,
        })),
        ...(scan ? { knowledgeDecisions: knowledgeCandidates.map((item) => ({
          candidateId: item.id,
          decision: knowledge.decisions[item.id],
          editedValue:
            knowledge.decisions[item.id] === "edit"
              ? knowledge.edits[item.id] ?? item.statement
              : undefined,
          reasonCode: knowledge.decisions[item.id] === "reject" ? knowledge.reasons[item.id] : undefined,
        })) } : {}),
      },
      {
        success: "Review applied and evidence history preserved.",
        onSuccess: () => scrollToNextReview(ids),
        onFailure: (result) => {
          if (result.code !== "COMPANY_SCAN_REVIEW_CONFLICT" && result.code !== "COMPANY_PROPOSAL_REVIEW_CONFLICT") return false;
          setConflicted(true);
          return true;
        },
      },
    );
  }
  return (
    <div className="ci-review-list ci-rq-group" role="group" aria-label={scan ? `Profile scan ${scan.id}` : `Evidence proposal ${proposal?.id}`}>
      {proposal && proposal.companyUpdatedAt !== company.updatedAt ? (
        <div className="ci-review-version-notice ci-review-version-notice--conflict" role="alert">
          <div><strong>This proposal needs an update</strong><p>The company changed after this proposal. Open its evidence and propose an update against the latest profile.</p></div>
          <a className="button secondary" href={`/competitive-intelligence/evidence/${proposal.evidenceId}#profile-proposal`}>Open evidence</a>
        </div>
      ) : null}
      {scan && scan.companyUpdatedAt !== company.updatedAt ? (
        <div className="ci-review-version-notice">
          <div><strong>Reviewing against the latest profile</strong><p>The company changed after this scan. Current values below are the latest version, and accepted suggestions will be merged into that version.</p></div>
        </div>
      ) : null}
      {conflicted ? (
        <div className="ci-review-version-notice ci-review-version-notice--conflict" role="alert">
          <div><strong>The profile changed again while this review was open</strong><p>{scan ? "Refresh the current values, then review every suggestion again before applying." : "Refresh the current values, then open the evidence to propose an updated review."}</p></div>
          <button type="button" className="button secondary" onClick={() => router.refresh()}>Refresh latest profile</button>
        </div>
      ) : null}
      <ReviewToolbar
        eyebrow={`${position && position.total > 1 ? `Set ${position.index} of ${position.total} · ` : ""}${scan ? "Profile scan" : `Evidence proposal v${proposal?.version}`}`}
        total={ids.length}
        blockingCount={blocking.length}
        missing={describeBlocking(Object.values(statuses))}
        tally={tally}
        recommended={recommendedFacts.length + recommendedFields.length}
        pending={pending}
        applyDisabled={conflicted || stale}
        onAcceptRecommended={() => { knowledge.acceptAll(recommendedFacts); fields.acceptAll(recommendedFields); focus.setOpenId(undefined); }}
        onNext={() => focus.goTo(nextOpenItem(ids, blocking, current ?? ""))}
        onApply={submit}
      >
        {proposal ? <a className="text-link" href={`/competitive-intelligence/evidence/${proposal.evidenceId}`}>View evidence →</a> : null}
        <StatusMessage message={message} tone={tone} />
      </ReviewToolbar>
      {knowledgeCandidates.map((candidate) => (
        <KnowledgeCandidateCard
          key={candidate.id}
          candidate={candidate}
          {...itemState(candidate.id)}
          repeats={repeats[candidate.id]}
          edited={knowledge.edits[candidate.id]}
          onEdit={knowledge.edit}
        />
      ))}
      {suggestions.map((suggestion) => (
        <FieldSuggestionCard
          key={suggestion.id}
          suggestion={suggestion}
          currentValue={currentValues[suggestion.fieldName]}
          {...itemState(suggestion.id)}
          repeats={repeats[suggestion.id]}
          edited={fields.edits[suggestion.id]}
          onEdit={fields.edit}
          mergeModeOffered={Boolean(scan)}
          mergeMode={mergeModes[suggestion.id] ?? "add"}
          onMergeMode={(id, mode) => setMergeModes((state) => ({ ...state, [id]: mode }))}
        />
      ))}
    </div>
  );
}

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
  onDone: () => void;
  /** Other pending sets that propose the same thing. */
  repeats?: number;
  shareCopies?: boolean;
  onShareCopies?: (value: boolean) => void;
}

export function KnowledgeCandidateCard({ candidate, open, status, pending, decision, edited, reason, onOpen, onDecide, onEdit, onReason, onDone, repeats, shareCopies, onShareCopies }: ItemState & {
  candidate: CiCompanyKnowledgeCandidate;
}) {
  const outcome = factOutcome({ decision });
  return (
    <ReviewItemShell
      id={candidate.id}
      open={open}
      status={status}
      decision={decision}
      eyebrow={`Company fact · ${candidate.topic.replaceAll("-", " ")}`}
      confidence={candidate.confidence}
      summary={decision === "edit" && edited ? edited : candidate.statement}
      outcome={outcome}
      onOpen={onOpen}
    >
      <section className="ci-rq-section">
        <EditableStatement
          id={candidate.id}
          label="Edit knowledge fact"
          editing={decision === "edit"}
          value={edited}
          fallback={candidate.statement}
          onChange={onEdit}
        />
        <p className="ci-why"><strong>Why it was suggested:</strong> {candidate.rationale}</p>
        {repeats ? <p className="ci-why"><strong>{repeatLabel(repeats)}.</strong> <label className="ml-1 inline-flex items-center gap-1"><input type="checkbox" checked={Boolean(shareCopies)} onChange={(event) => onShareCopies?.(event.target.checked)} /> Make the same decision for those copies</label> (each set is still applied on its own).</p> : null}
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

export function FieldSuggestionCard({
  suggestion, currentValue, mergeModeOffered, mergeMode, onMergeMode,
  open, status, pending, decision, edited, reason, onOpen, onDecide, onEdit, onReason, onDone, repeats, shareCopies, onShareCopies,
}: ItemState & {
  suggestion: CiCompanyFieldSuggestion;
  currentValue: unknown;
  mergeModeOffered: boolean;
  mergeMode: CiSuggestionMergeMode;
  onMergeMode: (id: string, mode: CiSuggestionMergeMode) => void;
}) {
  const fieldLabel = FIELD_LABELS[suggestion.fieldName] ?? suggestion.fieldName;
  const proposed = displayProfileValue(suggestion.suggestedValue);
  const choosesMergeMode = mergeModeOffered && (decision === "accept" || decision === "edit") && mergeModeEligibleFields.has(suggestion.fieldName);
  const outcome = fieldOutcome({ decision, fieldLabel, mergeMode: choosesMergeMode ? mergeMode : undefined });
  return (
    <ReviewItemShell
      id={suggestion.id}
      open={open}
      status={status}
      decision={decision}
      eyebrow={`Profile field · ${fieldLabel} · ${suggestion.operation}`}
      confidence={suggestion.confidence}
      summary={(decision === "edit" && edited ? edited : proposed).replace(/\s+/g, " ")}
      outcome={outcome}
      onOpen={onOpen}
    >
      <section className="ci-rq-section">
        <div className="ci-review-comparison">
          <div>
            <span>Current {fieldLabel}</span>
            <pre>{displayProfileValue(currentValue) || "Not set"}</pre>
          </div>
          <div>
            <span>Proposed</span>
            {decision === "edit" ? (
              <textarea
                aria-label={`Edit ${fieldLabel}`}
                value={edited ?? proposed}
                onChange={(event) => onEdit(suggestion.id, event.target.value)}
              />
            ) : (
              <pre>{proposed}</pre>
            )}
          </div>
        </div>
        <p className="ci-why"><strong>Why it was suggested:</strong> {suggestion.rationale}</p>
        {repeats ? <p className="ci-why"><strong>{repeatLabel(repeats)}.</strong> <label className="ml-1 inline-flex items-center gap-1"><input type="checkbox" checked={Boolean(shareCopies)} onChange={(event) => onShareCopies?.(event.target.checked)} /> Make the same decision for those copies</label> (each set is still applied on its own).</p> : null}
      </section>
      <section className="ci-rq-section">
        <h4>Evidence</h4>
        <EvidenceReferenceList references={suggestion.evidenceReferences} showFirst={1} />
      </section>
      <footer className="ci-rq-decide">
        <h4>{choosesMergeMode ? "1 · Your decision" : "Your decision"}</h4>
        <DecisionButtons id={suggestion.id} value={decision} disabled={pending} onChange={onDecide} />
        <RejectionReason id={suggestion.id} decision={decision} value={reason} onChange={onReason} />
        {choosesMergeMode ? (
          <div className="ci-match-choice" role="group" aria-label="Add or replace?" data-answered>
            <h4>2 · {suggestion.fieldName === "notes" ? "Add to Context, or replace it?" : "Add to the list, or replace it?"}</h4>
            <div className="ci-feedback-choice ci-decision-choice">
              {(["add", "overwrite"] as const).map((mode) => (
                <button type="button" key={mode} className={mergeMode === mode ? "active" : ""} aria-pressed={mergeMode === mode} disabled={pending} onClick={() => onMergeMode(suggestion.id, mode)}>
                  <span>{mode === "add" ? "Add" : "Replace"}</span>
                  <small>{mode === "add" ? "Keep what is there" : "Drop the current value"}</small>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <SettledLine status={status} decision={decision} outcome={outcome} onDone={onDone} />
      </footer>
    </ReviewItemShell>
  );
}
