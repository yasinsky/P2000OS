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
  isDecisionListComplete,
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
  DecisionButtons,
  EditableStatement,
  EvidenceReferenceList,
  RejectionReason,
  useDecisionState,
  type DecisionMap,
  type TextMap,
} from "./shared";

type ProfileGroup = Extract<CiProfileReviewGroup, { kind: "scan" | "proposal" }>;

/** Scan and evidence-proposal reviews: field suggestions plus (for scans) knowledge facts, applied together. */
export function ProfileReview({ company, review }: { company: CiCompany; review: ProfileGroup }) {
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
  if (!suggestions.length && !knowledgeCandidates.length) return null;
  const current = company as unknown as Record<string, unknown>;
  const complete =
    isDecisionListComplete(suggestions.map((item) => item.id), fields.decisions, fields.reasons) &&
    isDecisionListComplete(knowledgeCandidates.map((item) => item.id), knowledge.decisions, knowledge.reasons);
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
        onFailure: (result) => {
          if (result.code !== "COMPANY_SCAN_REVIEW_CONFLICT" && result.code !== "COMPANY_PROPOSAL_REVIEW_CONFLICT") return false;
          setConflicted(true);
          return true;
        },
      },
    );
  }
  return (
    <div className="ci-review-list" role="group" aria-label={scan ? `Profile scan ${scan.id}` : `Evidence proposal ${proposal?.id}`}>
      <div className="ci-record-topline">
        <strong>{scan ? "Profile scan" : `Evidence proposal v${proposal?.version}`}</strong>
        <span>{review.pendingCount} pending</span>
        {proposal ? <a href={`/competitive-intelligence/evidence/${proposal.evidenceId}`}>View evidence →</a> : null}
      </div>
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
      {knowledgeCandidates.length ? (
        <div className="ci-review-toolbar">
          <div>
            <strong>Top facts</strong>
            <span>{knowledgeCandidates.length} ranked by confidence</span>
          </div>
          <button
            type="button"
            className="button secondary"
            disabled={pending}
            onClick={() => knowledge.acceptAll(
              knowledgeCandidates.filter((item) => item.confidence >= 80).map((item) => item.id),
            )}
          >
            Accept recommended (80%+)
          </button>
        </div>
      ) : null}
      {knowledgeCandidates.map((candidate) => (
        <KnowledgeCandidateCard
          key={candidate.id}
          candidate={candidate}
          pending={pending}
          decisions={knowledge.decisions}
          edits={knowledge.edits}
          reasons={knowledge.reasons}
          onDecide={knowledge.decide}
          onEdit={knowledge.edit}
          onReason={knowledge.reason}
        />
      ))}
      {suggestions.map((suggestion) => (
        <FieldSuggestionCard
          key={suggestion.id}
          suggestion={suggestion}
          currentValue={current[suggestion.fieldName]}
          pending={pending}
          mergeModeOffered={Boolean(scan)}
          mergeMode={mergeModes[suggestion.id] ?? "add"}
          onMergeMode={(id, mode) => setMergeModes((state) => ({ ...state, [id]: mode }))}
          decisions={fields.decisions}
          edits={fields.edits}
          reasons={fields.reasons}
          onDecide={fields.decide}
          onEdit={fields.edit}
          onReason={fields.reason}
        />
      ))}
      <div className="ci-form-footer">
        <button
          type="button"
          className="button primary"
          disabled={pending || !complete || conflicted || Boolean(proposal && proposal.companyUpdatedAt !== company.updatedAt)}
          onClick={submit}
        >
          {pending ? "Applying…" : "Apply review"}
        </button>
        {!complete ? (
          <span className="ci-form-help">
            {[...suggestions.map((item) => fields.decisions[item.id]), ...knowledgeCandidates.map((item) => knowledge.decisions[item.id])].filter(Boolean).length} of {suggestions.length + knowledgeCandidates.length} decided.
            Choose Accept, Edit or Reject (with a reason) on every card, then apply.
          </span>
        ) : <span className="ci-form-help">All decided. Nothing is saved until you apply.</span>}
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

export function KnowledgeCandidateCard({ candidate, pending, decisions, edits, reasons, onDecide, onEdit, onReason }: ItemState & {
  candidate: CiCompanyKnowledgeCandidate;
}) {
  return (
    <article className="ci-review-card ci-fact-card">
      <div className="ci-review-heading">
        <div>
          <span>{candidate.topic.replaceAll("-", " ")} · knowledge fact</span>
          <strong>{candidate.confidence}% confidence</strong>
        </div>
        <p>{candidate.rationale}</p>
      </div>
      <EditableStatement
        id={candidate.id}
        label="Edit knowledge fact"
        editing={decisions[candidate.id] === "edit"}
        value={edits[candidate.id]}
        fallback={candidate.statement}
        onChange={onEdit}
      />
      <EvidenceReferenceList references={candidate.evidenceReferences} />
      <DecisionButtons id={candidate.id} value={decisions[candidate.id]} disabled={pending} onChange={onDecide} />
      <RejectionReason id={candidate.id} decision={decisions[candidate.id]} value={reasons[candidate.id]} onChange={onReason} />
    </article>
  );
}

export function FieldSuggestionCard({
  suggestion, currentValue, pending, mergeModeOffered, mergeMode, onMergeMode,
  decisions, edits, reasons, onDecide, onEdit, onReason,
}: ItemState & {
  suggestion: CiCompanyFieldSuggestion;
  currentValue: unknown;
  mergeModeOffered: boolean;
  mergeMode: CiSuggestionMergeMode;
  onMergeMode: (id: string, mode: CiSuggestionMergeMode) => void;
}) {
  const fieldLabel = suggestion.fieldName === "notes" ? "Context" : suggestion.fieldName;
  const decision = decisions[suggestion.id];
  return (
    <article className="ci-review-card">
      <div className="ci-review-heading">
        <div>
          <span>{suggestion.operation} · {fieldLabel}</span>
          <strong>{suggestion.confidence}% confidence</strong>
        </div>
        <p>{suggestion.rationale}</p>
      </div>
      <div className="ci-review-comparison">
        <div>
          <span>Current</span>
          <pre>{displayProfileValue(currentValue) || "Not set"}</pre>
        </div>
        <div>
          <span>Proposed</span>
          {decision === "edit" ? (
            <textarea
              aria-label={`Edit ${fieldLabel}`}
              value={edits[suggestion.id] ?? displayProfileValue(suggestion.suggestedValue)}
              onChange={(event) => onEdit(suggestion.id, event.target.value)}
            />
          ) : (
            <pre>{displayProfileValue(suggestion.suggestedValue)}</pre>
          )}
        </div>
      </div>
      <EvidenceReferenceList references={suggestion.evidenceReferences} />
      <DecisionButtons id={suggestion.id} value={decision} disabled={pending} onChange={onDecide} />
      <RejectionReason id={suggestion.id} decision={decision} value={reasons[suggestion.id]} onChange={onReason} />
      {mergeModeOffered && (decision === "accept" || decision === "edit") &&
        mergeModeEligibleFields.has(suggestion.fieldName) ? (
        <div className="ci-merge-mode-choice">
          <span>{suggestion.fieldName === "notes" ? "Add to Context, or replace it?" : "Add to the list, or replace it?"}</span>
          {(["add", "overwrite"] as const).map((mode) => (
            <button
              type="button"
              key={mode}
              className={mergeMode === mode ? "active" : ""}
              onClick={() => onMergeMode(suggestion.id, mode)}
            >
              {mode === "add" ? "Add" : "Overwrite"}
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}
