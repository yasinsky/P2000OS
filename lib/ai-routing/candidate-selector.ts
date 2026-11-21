import type { ProviderAdapterRegistry } from "../ai-providers/registry";
import type {
  CandidateScore,
  ModelProfile,
  ModuleAiPolicy,
  NormalizedAiTaskRequest,
  PerformanceEvidence,
  ProviderHealth,
  RoutingScoreWeights,
} from "./contracts";
import type { RoutingPolicy } from "./routing-policy";
import type { ModelConcurrencyManager } from "./concurrency-manager";
import { ECONOMY_ONLY_TAG } from "./model-registry";
import { quotaScopeForTask, type QuotaChecker } from "./quota-advisor";

export interface PerformanceEvidenceReader {
  getPerformanceEvidence(
    task: NormalizedAiTaskRequest,
    model: ModelProfile,
  ): Promise<PerformanceEvidence | null>;
}

export interface CandidateSelectionDependencies {
  policy: RoutingPolicy;
  modulePolicy?: ModuleAiPolicy;
  adapters: ProviderAdapterRegistry;
  performance: PerformanceEvidenceReader;
  providerHealth?: Map<string, ProviderHealth>;
  concurrency?: ModelConcurrencyManager;
  quotaAdvisor?: QuotaChecker;
  /** Providers in the order economy tasks should try them. */
  economyOrder?: string[];
  now?: Date;
}

const clamp = (value: number, minimum = 0, maximum = 1) =>
  Math.max(minimum, Math.min(maximum, value));
const rounded = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

export function estimateModelCostUsd(
  task: NormalizedAiTaskRequest,
  model: ModelProfile,
) {
  const cost = model.costProfile;
  if (
    cost.inputUsdPerMillionTokens == null &&
    cost.outputUsdPerMillionTokens == null &&
    cost.fixedRequestCostUsd == null
  ) {
    return undefined;
  }
  return (
    (cost.fixedRequestCostUsd ?? 0) +
    (task.estimatedInputTokens / 1_000_000) * (cost.inputUsdPerMillionTokens ?? 0) +
    (task.expectedOutputTokens / 1_000_000) * (cost.outputUsdPerMillionTokens ?? 0)
  );
}

function exclusionReasons(
  task: NormalizedAiTaskRequest,
  model: ModelProfile,
  dependencies: CandidateSelectionDependencies,
  estimatedCostUsd?: number,
  quotaFailureCategory?: "TASK_BUDGET_EXCEEDED" | "WORKFLOW_BUDGET_EXCEEDED",
) {
  const reasons: string[] = [];
  const { policy, adapters, providerHealth } = dependencies;
  const modelKey = `${model.providerId}/${model.modelId}`;
  const combinedTokens = task.estimatedInputTokens + task.expectedOutputTokens;

  if (!model.enabled) reasons.push("MODEL_DISABLED");
  if (policy.globallyExcludedProviders.includes(model.providerId)) {
    reasons.push("PROVIDER_GLOBALLY_PROHIBITED");
  }
  if (
    policy.globallyExcludedModels.includes(model.modelId) ||
    policy.globallyExcludedModels.includes(modelKey)
  ) {
    reasons.push("MODEL_GLOBALLY_PROHIBITED");
  }
  if (task.excludedProviders.includes(model.providerId)) {
    reasons.push("PROVIDER_EXCLUDED_BY_TASK_OR_MODULE");
  }
  if (task.excludedModels.includes(model.modelId) || task.excludedModels.includes(modelKey)) {
    reasons.push("MODEL_EXCLUDED_BY_TASK_OR_MODULE");
  }
  if (!adapters.has(model.providerId)) reasons.push("PROVIDER_ADAPTER_UNAVAILABLE");
  if (!model.supportedTaskKinds.includes(task.taskKind)) reasons.push("TASK_KIND_UNSUPPORTED");
  if (task.taskKind === "embedding" && !model.capabilities.embeddings) {
    reasons.push("EMBEDDINGS_UNSUPPORTED");
  }
  if (task.taskKind === "reranking" && !model.capabilities.reranking) {
    reasons.push("RERANKING_UNSUPPORTED");
  }
  if (task.requiresVision && !model.capabilities.vision) reasons.push("VISION_UNSUPPORTED");
  if (task.requiresLongContext && !model.capabilities.longContext) {
    reasons.push("LONG_CONTEXT_UNSUPPORTED");
  }
  if (task.requiresJsonSchema && !model.capabilities.jsonSchema) {
    reasons.push("JSON_SCHEMA_UNSUPPORTED");
  }
  if (task.outputFormat === "json" && !model.capabilities.jsonMode) {
    reasons.push("JSON_MODE_UNSUPPORTED");
  }
  if (task.requiresCitations && !model.capabilities.citations) {
    reasons.push("CITATIONS_UNSUPPORTED");
  }
  if (task.requiresTools.length > 0) {
    if (!model.capabilities.tools) {
      reasons.push("TOOLS_UNSUPPORTED");
    } else {
      const supported = new Set(model.capabilities.supportedTools ?? []);
      const missing = task.requiresTools.filter((tool) => !supported.has(tool));
      if (missing.length) reasons.push(`REQUIRED_TOOLS_UNSUPPORTED:${missing.sort().join(",")}`);
    }
  }
  if (model.contextWindowTokens != null && combinedTokens > model.contextWindowTokens) {
    reasons.push("CONTEXT_LIMIT_EXCEEDED");
  }
  if (model.maxOutputTokens != null && task.expectedOutputTokens > model.maxOutputTokens) {
    reasons.push("MAX_OUTPUT_TOKENS_EXCEEDED");
  }
  if (!model.dataPolicy.allowedSensitivityLevels.includes(task.dataSensitivity)) {
    reasons.push("DATA_POLICY_RESTRICTION");
  }
  if (model.tags?.includes(ECONOMY_ONLY_TAG) && task.qualityTier !== "economy") {
    reasons.push("MODEL_ECONOMY_ONLY");
  }
  const providerApprovalRequired =
    task.dataSensitivity === "confidential"
    || task.dataSensitivity === "restricted"
    || dependencies.modulePolicy?.providerApprovalRequiredFor?.includes(task.dataSensitivity);
  if (providerApprovalRequired) {
    const approval = model.dataPolicy.confidentialDataApproval;
    if (!approval?.retentionMode || !approval.approvalReference.trim()) {
      reasons.push("CONFIDENTIAL_DATA_PROVIDER_NOT_APPROVED");
    }
  }
  if (quotaFailureCategory) reasons.push(quotaFailureCategory);
  if (estimatedCostUsd != null && estimatedCostUsd > task.maxCostUsd) {
    reasons.push("TASK_BUDGET_EXCEEDED");
  }
  if (estimatedCostUsd == null && Number.isFinite(task.maxCostUsd)) {
    reasons.push("COST_ESTIMATE_UNAVAILABLE");
  }
  const workflow = task.workflowContext;
  if (
    workflow?.workflowCostLimitUsd != null &&
    estimatedCostUsd != null &&
    (workflow.cumulativeCostUsd ?? 0) + estimatedCostUsd > workflow.workflowCostLimitUsd
  ) {
    reasons.push("WORKFLOW_BUDGET_EXCEEDED");
  }
  if (model.operationalProfile.expectedLatencyMs != null) {
    if (model.operationalProfile.expectedLatencyMs > task.maxLatencyMs) {
      reasons.push("MAX_LATENCY_EXCEEDED");
    }
  }
  const health = providerHealth?.get(model.providerId);
  if (
    health?.status === "unavailable" ||
    (health && health.score < policy.providerHealth.unavailableScoreThreshold)
  ) {
    reasons.push("PROVIDER_UNAVAILABLE");
  }
  if (dependencies.concurrency && !dependencies.concurrency.isAvailable(model)) {
    reasons.push("CONCURRENCY_LIMIT_REACHED");
  }
  return reasons;
}

function taskQualityScore(task: NormalizedAiTaskRequest, model: ModelProfile) {
  const baseline = model.baselineScores;
  const primary =
    task.taskKind === "extraction" || task.taskKind === "classification"
      ? baseline.extraction
      : task.taskKind === "summarization" || task.taskKind === "translation"
        ? baseline.summarization
        : task.taskKind === "reasoning" ||
            task.taskKind === "comparison" ||
            task.taskKind === "ranking" ||
            task.taskKind === "verification" ||
            task.taskKind === "research_synthesis"
          ? baseline.reasoning
          : baseline.instructionFollowing;
  return clamp(primary * 0.75 + baseline.instructionFollowing * 0.25);
}

function scoreWeights(
  policy: RoutingPolicy,
  task: NormalizedAiTaskRequest,
  modulePolicy?: ModuleAiPolicy,
) {
  return {
    ...policy.defaultScoreWeights,
    ...policy.qualityTiers[task.qualityTier].weightOverrides,
    ...modulePolicy?.scoreWeightOverrides,
  };
}

export function conservativeFeedbackAdjustment(
  baselineSuccess: number,
  evidence: PerformanceEvidence | null,
  policy: RoutingPolicy,
  now = new Date(),
) {
  if (!evidence || evidence.sampleCount === 0) return 0;
  const observed =
    (evidence.successCount +
      policy.feedback.priorStrength * baselineSuccess) /
    (evidence.sampleCount + policy.feedback.priorStrength);
  let adjustment = observed - baselineSuccess;
  if (evidence.mostRecentObservationAt) {
    const ageDays = Math.max(
      0,
      (now.getTime() - Date.parse(evidence.mostRecentObservationAt)) / 86_400_000,
    );
    const recencyWeight = 0.5 ** (ageDays / policy.feedback.recencyHalfLifeDays);
    adjustment *= recencyWeight;
  }
  adjustment = clamp(
    adjustment,
    policy.feedback.maximumNegativeAdjustment,
    policy.feedback.maximumPositiveAdjustment,
  );
  return rounded(adjustment);
}

function explorationScore(
  task: NormalizedAiTaskRequest,
  evidence: PerformanceEvidence | null,
  estimatedCostUsd: number | undefined,
  cheapestEligibleCost: number | undefined,
  policy: RoutingPolicy,
) {
  if (
    !policy.exploration.enabled ||
    (task.qualityTier === "critical" && policy.exploration.disabledForCritical) ||
    task.latencyPreference === "interactive" ||
    task.dataSensitivity !== "public"
  ) {
    return 0;
  }
  if (
    estimatedCostUsd != null &&
    cheapestEligibleCost != null &&
    estimatedCostUsd > cheapestEligibleCost * policy.exploration.maximumCostRatio
  ) {
    return 0;
  }
  const observations = evidence?.sampleCount ?? 0;
  return clamp(
    (1 - observations / policy.feedback.minimumObservationsForStrongAdjustment) *
      policy.exploration.maximumScoreBoost,
    0,
    policy.exploration.maximumScoreBoost,
  );
}

export async function evaluateCandidates(
  task: NormalizedAiTaskRequest,
  models: ModelProfile[],
  dependencies: CandidateSelectionDependencies,
): Promise<CandidateScore[]> {
  const now = dependencies.now ?? new Date();
  const preliminary = await Promise.all(models.map(async (model) => {
    const estimatedCostUsd = estimateModelCostUsd(task, model);
    let quotaFailureCategory:
      | "TASK_BUDGET_EXCEEDED"
      | "WORKFLOW_BUDGET_EXCEEDED"
      | undefined;
    if (dependencies.quotaAdvisor && estimatedCostUsd != null) {
      const scope = quotaScopeForTask(task);
      try {
        const check = await dependencies.quotaAdvisor.checkQuota(
          scope.scopeType,
          scope.scopeId,
          estimatedCostUsd,
        );
        quotaFailureCategory = check.failureCategory;
      } catch (error) {
        console.error(JSON.stringify({
          component: "ai_quota_advisor",
          scopeType: scope.scopeType,
          scopeId: scope.scopeId,
          status: "check_failed",
          message: error instanceof Error ? error.message : "Unknown quota check error",
        }));
      }
    }
    return {
      model,
      estimatedCostUsd,
      reasons: exclusionReasons(
        task,
        model,
        dependencies,
        estimatedCostUsd,
        quotaFailureCategory,
      ),
    };
  }));
  const eligibleCosts = preliminary
    .filter((item) => item.reasons.length === 0 && item.estimatedCostUsd != null)
    .map((item) => item.estimatedCostUsd as number);
  const cheapestEligibleCost = eligibleCosts.length ? Math.min(...eligibleCosts) : undefined;
  const weights = scoreWeights(dependencies.policy, task, dependencies.modulePolicy);

  const candidates = await Promise.all(
    preliminary.map(async ({ model, estimatedCostUsd, reasons }): Promise<CandidateScore> => {
      const zeroComponents: CandidateScore["componentScores"] = {
        capabilityFit: 0,
        expectedQuality: 0,
        historicalSuccess: 0,
        structuredOutputReliability: 0,
        costEfficiency: 0,
        latencyFit: 0,
        operationalReliability: 0,
        modulePreference: 0,
        explorationValue: 0,
      };
      if (reasons.length) {
        return {
          providerId: model.providerId,
          modelId: model.modelId,
          eligible: false,
          exclusionReasons: reasons,
          componentScores: zeroComponents,
          estimatedCostUsd,
          estimatedLatencyMs: model.operationalProfile.expectedLatencyMs,
        };
      }

      const evidence = await dependencies.performance.getPerformanceEvidence(task, model);
      const baselineSuccess = model.baselineScores.reliability;
      const feedbackAdjustment = conservativeFeedbackAdjustment(
        baselineSuccess,
        evidence,
        dependencies.policy,
        now,
      );
      const expectedLatencyMs = model.operationalProfile.expectedLatencyMs;
      const preferred =
        task.preferredModels.includes(model.modelId) ||
        task.preferredModels.includes(`${model.providerId}/${model.modelId}`) ||
        task.preferredProviders.includes(model.providerId);
      const modulePreferred =
        dependencies.modulePolicy?.preferredModels?.includes(model.modelId) ||
        dependencies.modulePolicy?.preferredProviders?.includes(model.providerId);
      const health = dependencies.providerHealth?.get(model.providerId);
      const components: CandidateScore["componentScores"] = {
        capabilityFit: 1,
        expectedQuality: taskQualityScore(task, model),
        historicalSuccess: clamp(baselineSuccess + feedbackAdjustment),
        structuredOutputReliability:
          task.outputFormat === "text" ? 0.8 : model.baselineScores.structuredOutput,
        costEfficiency:
          estimatedCostUsd == null
            ? 0.35
            : cheapestEligibleCost == null
              ? 0.5
              : clamp(cheapestEligibleCost / Math.max(estimatedCostUsd, 0.000000001)),
        latencyFit:
          expectedLatencyMs == null
            ? 0.5
            : clamp(1 - expectedLatencyMs / Math.max(task.maxLatencyMs, 1)),
        operationalReliability: clamp(
          model.baselineScores.reliability * 0.7 + (health?.score ?? 0.8) * 0.3,
        ),
        modulePreference: preferred ? 1 : modulePreferred ? 0.8 : 0.5,
        explorationValue: explorationScore(
          task,
          evidence,
          estimatedCostUsd,
          cheapestEligibleCost,
          dependencies.policy,
        ),
      };
      const weighted = Object.entries(components).reduce(
        (total, [key, value]) => total + value * weights[key as keyof RoutingScoreWeights],
        0,
      );
      const weightTotal = Object.values(weights).reduce((total, value) => total + value, 0);
      return {
        providerId: model.providerId,
        modelId: model.modelId,
        eligible: true,
        exclusionReasons: [],
        componentScores: Object.fromEntries(
          Object.entries(components).map(([key, value]) => [key, rounded(value)]),
        ) as CandidateScore["componentScores"],
        estimatedCostUsd,
        estimatedLatencyMs: expectedLatencyMs,
        totalScore: rounded(weighted / weightTotal),
        feedbackAdjustment,
      };
    }),
  );

  const economyRank = (providerId: string) => {
    const rank = task.qualityTier === "economy" ? dependencies.economyOrder?.indexOf(providerId) ?? -1 : -1;
    return rank < 0 ? Number.POSITIVE_INFINITY : rank;
  };
  // Skip a provider that just rate limited, but only while another eligible model remains.
  const coolingDown = (providerId: string) => {
    const until = dependencies.providerHealth?.get(providerId)?.rateLimitedUntil;
    return until != null && Date.parse(until) > now.getTime();
  };
  const hasAlternative = candidates.some((item) => item.eligible && !coolingDown(item.providerId));
  if (hasAlternative) {
    for (const item of candidates) {
      if (item.eligible && coolingDown(item.providerId)) {
        item.eligible = false;
        item.exclusionReasons = [...item.exclusionReasons, "PROVIDER_RATE_LIMIT_COOLDOWN"];
      }
    }
  }
  return candidates.sort((left, right) => {
    if (left.eligible !== right.eligible) return left.eligible ? -1 : 1;
    const rankDifference = economyRank(left.providerId) - economyRank(right.providerId);
    if (rankDifference) return rankDifference;
    const scoreDifference = (right.totalScore ?? -1) - (left.totalScore ?? -1);
    if (scoreDifference !== 0) return scoreDifference;
    const costDifference =
      (left.estimatedCostUsd ?? Number.POSITIVE_INFINITY) -
      (right.estimatedCostUsd ?? Number.POSITIVE_INFINITY);
    if (costDifference !== 0) return costDifference;
    return `${left.providerId}/${left.modelId}`.localeCompare(
      `${right.providerId}/${right.modelId}`,
    );
  });
}
