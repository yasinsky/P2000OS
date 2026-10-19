import { CI_RANKING_POLICY_VERSION } from "./ranking";
import {
  CI_ANALYSIS_SCHEMA_VERSION,
  CI_GOVERNANCE_ANALYSIS_SCHEMA_VERSION,
  CI_PIPELINE_VERSION,
  CI_PROFILE_PROPOSAL_SCHEMA_VERSION,
  CI_PROFILE_SCAN_SCHEMA_VERSION,
} from "./types";

/**
 * Structured feedback events (framework "Data problems" 4, plan section 4.4).
 * Every human decision (accept, edit, reject, correction, grade override, ignore)
 * is recorded with the policy versions in force so the aggregation report can
 * propose versioned policy changes. Nothing here changes behaviour by itself.
 */

export const CI_FEEDBACK_DECISIONS = [
  "accept",
  "edit",
  "reject",
  "correct",
  "grade_override",
  "ignore",
] as const;
export type CiFeedbackDecision = (typeof CI_FEEDBACK_DECISIONS)[number];

const DECISION_OUTCOMES: Record<CiFeedbackDecision, string> = {
  accept: "accepted",
  edit: "accepted_with_edits",
  reject: "rejected",
  correct: "corrected",
  grade_override: "overridden",
  ignore: "ignored",
};

export interface CiPolicyVersions {
  ranking: string;
  pipeline: string;
  analysisSchema: string;
  governanceAnalysisSchema: string;
  profileScanSchema: string;
  profileProposalSchema: string;
  [extra: string]: string;
}

/** The versions in force right now; callers add task-specific ones (prompt schema, extraction version). */
export function currentPolicyVersions(extra: Record<string, string> = {}): CiPolicyVersions {
  return {
    ranking: CI_RANKING_POLICY_VERSION,
    pipeline: CI_PIPELINE_VERSION,
    analysisSchema: CI_ANALYSIS_SCHEMA_VERSION,
    governanceAnalysisSchema: CI_GOVERNANCE_ANALYSIS_SCHEMA_VERSION,
    profileScanSchema: CI_PROFILE_SCAN_SCHEMA_VERSION,
    profileProposalSchema: CI_PROFILE_PROPOSAL_SCHEMA_VERSION,
    ...extra,
  };
}

/** Pattern dimensions the aggregation report rolls feedback up by. */
export interface CiFeedbackPattern {
  sourceClass?: string | null;
  host?: string | null;
  claimType?: number | null;
  stage?: string | null;
  providerId?: string | null;
  modelId?: string | null;
  [extra: string]: string | number | boolean | null | undefined;
}

export interface CiDecisionInput {
  entityType: string;
  entityId: string;
  decision: CiFeedbackDecision;
  reason?: string | null;
  taskId?: string | null;
  helpful?: boolean | null;
  comment?: string | null;
  policyVersions?: Partial<CiPolicyVersions> & Record<string, string>;
  pattern?: CiFeedbackPattern;
}

export interface CiFeedbackRecord {
  id: string;
  entityType: string;
  entityId: string;
  taskId: string | null;
  outcome: string;
  helpful: boolean | null;
  comment: string | null;
  decision: CiFeedbackDecision;
  reason: string | null;
  policyVersions: CiPolicyVersions;
  pattern: CiFeedbackPattern;
  createdAt: string;
}

export function isFeedbackDecision(value: unknown): value is CiFeedbackDecision {
  return typeof value === "string" && (CI_FEEDBACK_DECISIONS as readonly string[]).includes(value);
}

function compactPattern(pattern: CiFeedbackPattern = {}): CiFeedbackPattern {
  return Object.fromEntries(
    Object.entries(pattern).filter(([, value]) => value !== undefined && value !== null && value !== ""),
  );
}

/** Pure: builds the row for ci_feedback. The repository persists it. */
export function buildDecisionRecord(
  input: CiDecisionInput,
  context: { id: string; createdAt: string },
): CiFeedbackRecord {
  if (!isFeedbackDecision(input.decision)) {
    throw new Error(`Unknown feedback decision: ${String(input.decision)}`);
  }
  const reason = input.reason?.trim() || null;
  return {
    id: context.id,
    entityType: input.entityType,
    entityId: input.entityId,
    taskId: input.taskId ?? null,
    outcome: DECISION_OUTCOMES[input.decision],
    helpful: input.helpful ?? null,
    comment: input.comment ?? reason,
    decision: input.decision,
    reason,
    policyVersions: currentPolicyVersions(input.policyVersions ?? {}),
    pattern: compactPattern(input.pattern),
    createdAt: context.createdAt,
  };
}

export interface FeedbackSink {
  addFeedback(record: CiFeedbackRecord): Promise<unknown>;
}

/** Records one human decision as a structured feedback event. */
export async function recordDecision(
  repository: FeedbackSink,
  input: CiDecisionInput,
  context: { id: () => string; now: () => Date },
) {
  const record = buildDecisionRecord(input, { id: context.id(), createdAt: context.now().toISOString() });
  await repository.addFeedback(record);
  return record;
}
