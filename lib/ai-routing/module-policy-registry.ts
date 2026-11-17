import type { ModuleAiPolicy } from "./contracts";

export const defaultModulePolicies: ModuleAiPolicy[] = [
  {
    moduleId: "competitor-intelligence",
    defaultQualityTier: "standard",
    defaultMaxCostUsd: 0.25,
    policyTags: ["evidence-grounded", "structured-output"],
    retryPolicy: {
      maxTotalAttempts: 3,
      maxAttemptsPerModel: 2,
      maxDistinctModels: 2,
      // Economy tasks try the free tier first; without this a rate-limited call had no paid model to fall to.
      allowFallbackModel: true,
    },
    scoreWeightOverrides: {
      expectedQuality: 0.24,
      structuredOutputReliability: 0.15,
      capabilityFit: 0.2,
    },
  },
  {
    moduleId: "ai-cost-lab",
    defaultQualityTier: "economy",
    defaultMaxCostUsd: 0.05,
    policyTags: ["deterministic-classification", "structured-output"],
    scoreWeightOverrides: {
      structuredOutputReliability: 0.2,
      costEfficiency: 0.22,
    },
  },
  {
    moduleId: "email-intake",
    allowedTaskKinds: ["extraction", "summarization", "comparison", "reasoning", "embedding"],
    defaultQualityTier: "standard",
    defaultMaxCostUsd: 0.1,
    providerApprovalRequiredFor: ["confidential", "restricted"],
    policyTags: ["confidential-email", "evidence-grounded", "provider-approval-required"],
  },
  {
    // Persona wizard: one drafting run per persona over uploaded research documents.
    moduleId: "personas",
    allowedTaskKinds: ["extraction"],
    defaultQualityTier: "high",
    defaultMaxCostUsd: 0.5,
    policyTags: ["evidence-grounded", "structured-output", "personal-data-redacted"],
    retryPolicy: { maxTotalAttempts: 2, maxAttemptsPerModel: 1, maxDistinctModels: 2 },
  },
];

export class ModulePolicyRegistry {
  private readonly policies: Map<string, ModuleAiPolicy>;

  constructor(policies: ModuleAiPolicy[] = defaultModulePolicies) {
    this.policies = new Map(policies.map((policy) => [policy.moduleId, policy]));
  }

  get(moduleId: string) {
    return this.policies.get(moduleId);
  }
}
