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

function selectFallbacks(
  primary: CandidateScore,
  eligible: CandidateScore[],
  limit: number,
) {
  const remaining = eligible.filter(
    (candidate) =>
      candidate.providerId !== primary.providerId ||
      candidate.modelId !== primary.modelId,
  );
  const selected: CandidateScore[] = [];
  const representedProviders = new Set([primary.providerId]);

  while (selected.length < limit && remaining.length > 0) {
    const providerDiverseIndex = remaining.findIndex(
      (candidate) => !representedProviders.has(candidate.providerId),
    );
    const [candidate] = remaining.splice(
      providerDiverseIndex >= 0 ? providerDiverseIndex : 0,
      1,
    );
    if (!candidate) break;
    selected.push(candidate);
    representedProviders.add(candidate.providerId);
  }

  return selected;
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
  const selectedFallbacks = retryPolicy.allowFallbackModel
    ? selectFallbacks(primary, eligible, fallbackLimit)
    : [];
  const fallbackCandidates = selectedFallbacks.map(({ providerId, modelId }) => ({
    providerId,
    modelId,
  }));
  const maximumPlannedCostUsd = [primary, ...selectedFallbacks].reduce(
    (sum, candidate) => sum + (candidate.estimatedCostUsd ?? 0),
    0,
  );
  const requirements = [
    task.taskKind.replaceAll("_", " "),
    task.outputFormat !== "text" ? `${task.outputFormat} output` : null,
    task.latencyPreference === "interactive" ? "interactive latency" : null,
    `the ${task.qualityTier} quality tier`,
  ].filter(Boolean);
  const excludedCount = candidates.length - eligible.length;
  const plannedProviderCount = new Set(
    [primary, ...selectedFallbacks].map((candidate) => candidate.providerId),
  ).size;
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
      `${fallbackCandidates.length} fallback(s) across ${plannedProviderCount} provider(s) were fixed before execution.`,
  };
}
