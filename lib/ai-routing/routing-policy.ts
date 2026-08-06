import type {
  QualityTier,
  RetryPolicy,
  RoutingScoreWeights,
} from "./contracts";

export interface RoutingPolicy {
  version: string;
  hardMaxTotalAttempts: number;
  absoluteMaxCostUsd: number;
  absoluteMaxLatencyMs: number;
  globallyExcludedProviders: string[];
  globallyExcludedModels: string[];
  defaultScoreWeights: RoutingScoreWeights;
  qualityTiers: Record<
    QualityTier,
    {
      maxCostUsd: number;
      maxLatencyMs: number;
      expectedOutputTokens: number;
      retryPolicy: RetryPolicy;
      weightOverrides: Partial<RoutingScoreWeights>;
      requireExplicitValidation: boolean;
    }
  >;
  feedback: {
    priorStrength: number;
    maximumPositiveAdjustment: number;
    maximumNegativeAdjustment: number;
    minimumObservationsForStrongAdjustment: number;
    recencyHalfLifeDays: number;
  };
  exploration: {
    enabled: boolean;
    maximumScoreBoost: number;
    maximumCostRatio: number;
    disabledForCritical: boolean;
  };
  providerHealth: {
    unavailableScoreThreshold: number;
    degradedScoreThreshold: number;
  };
}

const retryableFailureTypes: RetryPolicy["retryableFailureTypes"] = [
  "timeout",
  "rate_limit",
  "temporary_provider_failure",
  "authentication_failure",
  "request_rejected",
  "refusal",
  "invalid_provider_response",
  "invalid_json",
  "schema_validation",
  "incomplete_output",
  "module_validation",
];

function retryPolicy(
  maxTotalAttempts: number,
  options: Partial<RetryPolicy> = {},
): RetryPolicy {
  return {
    maxTotalAttempts,
    maxAttemptsPerModel: Math.min(2, maxTotalAttempts),
    maxDistinctModels: Math.min(2, maxTotalAttempts),
    allowSameModelRetry: maxTotalAttempts > 1,
    allowFallbackModel: maxTotalAttempts > 1,
    allowQualityEscalation: maxTotalAttempts > 1,
    allowRepairAttempt: maxTotalAttempts > 1,
    retryableFailureTypes,
    ...options,
  };
}

export const routingPolicyV1: RoutingPolicy = {
  version: "2.2.0",
  hardMaxTotalAttempts: 3,
  absoluteMaxCostUsd: 2,
  absoluteMaxLatencyMs: 240_000,
  globallyExcludedProviders: [],
  globallyExcludedModels: [],
  defaultScoreWeights: {
    capabilityFit: 0.18,
    expectedQuality: 0.2,
    historicalSuccess: 0.12,
    structuredOutputReliability: 0.1,
    costEfficiency: 0.12,
    latencyFit: 0.1,
    operationalReliability: 0.1,
    modulePreference: 0.06,
    explorationValue: 0.02,
  },
  qualityTiers: {
    economy: {
      maxCostUsd: 0.05,
      maxLatencyMs: 15_000,
      expectedOutputTokens: 400,
      retryPolicy: retryPolicy(1, {
        maxAttemptsPerModel: 1,
        maxDistinctModels: 1,
        allowSameModelRetry: false,
        allowFallbackModel: false,
        allowQualityEscalation: false,
        allowRepairAttempt: false,
      }),
      weightOverrides: { costEfficiency: 0.24, expectedQuality: 0.12, latencyFit: 0.16 },
      requireExplicitValidation: false,
    },
    standard: {
      maxCostUsd: 0.25,
      maxLatencyMs: 30_000,
      expectedOutputTokens: 800,
      retryPolicy: retryPolicy(2),
      weightOverrides: {},
      requireExplicitValidation: false,
    },
    high: {
      maxCostUsd: 1,
      maxLatencyMs: 240_000,
      expectedOutputTokens: 1_500,
      retryPolicy: retryPolicy(2),
      weightOverrides: {
        expectedQuality: 0.3,
        operationalReliability: 0.14,
        costEfficiency: 0.06,
      },
      requireExplicitValidation: true,
    },
    critical: {
      maxCostUsd: 2,
      maxLatencyMs: 240_000,
      expectedOutputTokens: 2_000,
      retryPolicy: retryPolicy(3, {
        maxAttemptsPerModel: 2,
        maxDistinctModels: 2,
      }),
      weightOverrides: {
        expectedQuality: 0.34,
        historicalSuccess: 0.16,
        operationalReliability: 0.16,
        costEfficiency: 0.03,
        explorationValue: 0,
      },
      requireExplicitValidation: true,
    },
  },
  feedback: {
    priorStrength: 20,
    maximumPositiveAdjustment: 0.15,
    maximumNegativeAdjustment: -0.2,
    minimumObservationsForStrongAdjustment: 20,
    recencyHalfLifeDays: 90,
  },
  exploration: {
    enabled: false,
    maximumScoreBoost: 0.04,
    maximumCostRatio: 1.1,
    disabledForCritical: true,
  },
  providerHealth: {
    unavailableScoreThreshold: 0.15,
    degradedScoreThreshold: 0.6,
  },
};
