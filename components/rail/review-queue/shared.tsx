"use client";

import { useState } from "react";
import type { CiCompanySuggestionEvidence, CiReviewDecision } from "../../../lib/competitive-intelligence/types";
import { RejectionReasonSelect } from "../../competitive-intelligence-actions";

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
    setDecisions((state) => ({ ...state, ...Object.fromEntries(ids.map((id) => [id, "accept" as const])) }));
  }
  return { decisions, edits, reasons, reset, decide, edit, reason, acceptAll, setDecisions };
}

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
    <div className="ci-feedback-choice">
      {(["accept", "edit", "reject"] as const).map((decision) => (
        <button
          type="button"
          key={decision}
          className={value === decision ? "active" : ""}
          aria-pressed={value === decision}
          disabled={disabled}
          onClick={() => onChange(id, decision)}
        >
          {decision[0].toUpperCase() + decision.slice(1)}
        </button>
      ))}
    </div>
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
  storedLabel = "Evidence",
  originalLabel = "Source ↗",
}: {
  references: CiCompanySuggestionEvidence[];
  storedLabel?: string;
  originalLabel?: string;
}) {
  return (
    <div className="ci-review-evidence">
      {references.map((reference, index) => (
        <div key={`${reference.evidenceId}-${index}`}>
          <blockquote>“{reference.excerpt}”</blockquote>
          <p>{reference.claim}</p>
          <span>
            <a href={`/competitive-intelligence/evidence/${reference.evidenceId}`}>{storedLabel}</a>
            {" · "}
            <a href={reference.sourceUrl} target="_blank" rel="noreferrer">{originalLabel}</a>
          </span>
        </div>
      ))}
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
