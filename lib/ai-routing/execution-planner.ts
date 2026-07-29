import type {
  CandidateScore,
  ExecutionPlan,
  NormalizedAiTaskRequest,
  RetryPolicy,
} from "./contracts";

export class NoEligibleModelError extends Error {
  readonly code = "NO_ELIGIBLE_MODEL";

  constructor(public readonly candidates: CandidateScore[]) {
    super("No registered model satisfies all task constraints");
  }
}

export function createExecutionPlan(
  task: NormalizedAiTaskRequest,
  candidates: CandidateScore[],
  retryPolicy: RetryPolicy,
): ExecutionPlan {
  const eligible = candidates.filter((candidate) => candidate.eligible);
  const primary = eligible[0];
  if (!primary) throw new NoEligibleModelError(candidates);
  const fallbackLimit = Math.max(0, retryPolicy.maxDistinctModels - 1);
  const fallbackCandidates = retryPolicy.allowFallbackModel
    ? eligible
        .slice(1, 1 + fallbackLimit)
        .map(({ providerId, modelId }) => ({ providerId, modelId }))
    : [];
  const maximumPlannedCostUsd = [
    primary,
    ...eligible.slice(1, 1 + fallbackCandidates.length),
  ].reduce((sum, candidate) => sum + (candidate.estimatedCostUsd ?? 0), 0);
  const requirements = [
    task.taskKind.replaceAll("_", " "),
    task.outputFormat !== "text" ? `${task.outputFormat} output` : null,
    task.latencyPreference === "interactive" ? "interactive latency" : null,
    `the ${task.qualityTier} quality tier`,
  ].filter(Boolean);
  const excludedCount = candidates.length - eligible.length;
  const serializableValidationPlan = { ...task.validation };
  delete serializableValidationPlan.customValidator;

  return {
    taskId: task.taskId,
    selectedCandidate: {
      providerId: primary.providerId,
      modelId: primary.modelId,
    },
    fallbackCandidates,
    retryPolicy,
    validationPlan: serializableValidationPlan,
    estimatedPrimaryCostUsd: primary.estimatedCostUsd,
    maximumPlannedCostUsd,
    routingReasonCode:
      primary.componentScores.explorationValue > 0
        ? "BEST_POLICY_SCORE_WITH_EXPLORATION"
        : "BEST_POLICY_SCORE",
    routingExplanation:
      `Selected ${primary.providerId}/${primary.modelId} as the highest-scoring eligible model ` +
      `for ${requirements.join(", ")}. ${excludedCount} candidate(s) were excluded by hard rules; ` +
      `${fallbackCandidates.length} fallback(s) were fixed before execution.`,
  };
}
