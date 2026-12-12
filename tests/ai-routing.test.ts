import assert from "node:assert/strict";
import test from "node:test";
import {
  conservativeFeedbackAdjustment,
  evaluateCandidates,
} from "../lib/ai-routing/candidate-selector";
import { ModelConcurrencyManager } from "../lib/ai-routing/concurrency-manager";
import type {
  AiTaskRequest,
  CandidateScore,
  ModelProfile,
  PerformanceEvidence,
  RoutingScoreWeights,
} from "../lib/ai-routing/contracts";
import {
  createModelProfile,
  createProviderModelProfiles,
  StaticModelRegistry,
} from "../lib/ai-routing/model-registry";
import { createExecutionPlan } from "../lib/ai-routing/execution-planner";
import {
  ModulePolicyRegistry,
} from "../lib/ai-routing/module-policy-registry";
import {
  shouldUseSemanticValidation,
  validateOutput,
} from "../lib/ai-routing/output-validator";
import { ProviderHealthMonitor } from "../lib/ai-routing/provider-health";
import {
  InMemoryRoutingRepository,
} from "../lib/ai-routing/repository";
import { SharedAiReasoningRouter } from "../lib/ai-routing/router";
import { routingPolicyV1 } from "../lib/ai-routing/routing-policy";
import { normalizeTaskRequest } from "../lib/ai-routing/task-normalizer";
import { DeterministicMockProvider } from "../lib/ai-providers/mock-provider";
import { ProviderAdapterRegistry } from "../lib/ai-providers/registry";
import type { ModelInvocationRequest } from "../lib/ai-providers/adapter";
import { ciStructuredAnalysisSchema } from "../lib/competitive-intelligence/analysis-output";
import { CI_BUYING_STAGE_SLUGS } from "../lib/competitive-intelligence/stage-prior";
import { ciSignalOutputSchema } from "../lib/competitive-intelligence/signal-extraction";
import type {
  AiRoutingTelemetry,
  AttemptTelemetryInput,
} from "../lib/ai-telemetry/cost-lab-adapter";
import { createCostLabRoutingTelemetry } from "../lib/ai-telemetry/cost-lab-adapter";

class TelemetrySpy implements AiRoutingTelemetry {
  readonly events: AttemptTelemetryInput[] = [];
  constructor(private readonly succeeds = true) {}
  async reportAttempt(input: AttemptTelemetryInput) {
    this.events.push(input);
    return this.succeeds ? { ok: true } : { ok: false, error: "offline" };
  }
}

function profiles(providerId = "mock"): ModelProfile[] {
  return [
    createModelProfile({
      providerId,
      modelId: "fast",
      displayName: "Fast",
      kind: "fast",
    }),
    createModelProfile({
      providerId,
      modelId: "balanced",
      displayName: "Balanced",
      kind: "balanced",
    }),
    createModelProfile({
      providerId,
      modelId: "reasoning",
      displayName: "Reasoning",
      kind: "reasoning",
    }),
    createModelProfile({
      providerId,
      modelId: "structured",
      displayName: "Structured",
      kind: "structured",
    }),
  ];
}

function task(
  overrides: Partial<AiTaskRequest> = {},
): AiTaskRequest {
  return {
    taskId: crypto.randomUUID(),
    moduleId: "competitor-intelligence",
    taskKind: "extraction",
    input: "A competitor launched a new enterprise plan.",
    instructions: "Extract the material change.",
    outputFormat: "structured",
    outputSchema: {
      type: "object",
      required: ["ok"],
      properties: { ok: { type: "boolean" } },
    },
    qualityTier: "standard",
    latencyPreference: "normal",
    dataSensitivity: "public",
    requiresJsonSchema: true,
    maxCostUsd: 0.25,
    ...overrides,
  };
}

function makeRouter(options: {
  responses?: ConstructorParameters<typeof DeterministicMockProvider>[1];
  modelProfiles?: ModelProfile[];
  telemetry?: TelemetrySpy;
  repository?: InMemoryRoutingRepository;
  modulePolicies?: ModulePolicyRegistry;
} = {}) {
  const repository = options.repository ?? new InMemoryRoutingRepository();
  const telemetry = options.telemetry ?? new TelemetrySpy();
  const adapter = new DeterministicMockProvider("mock", options.responses);
  const adapters = new ProviderAdapterRegistry([adapter]);
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(options.modelProfiles ?? profiles()),
    modulePolicies: options.modulePolicies ?? new ModulePolicyRegistry(),
    adapters,
    repository,
    telemetry,
    now: () => new Date("2026-07-26T12:00:00Z"),
  });
  return { router, repository, telemetry, adapter, adapters };
}

function normalized(overrides: Partial<AiTaskRequest> = {}) {
  return normalizeTaskRequest(
    task(overrides),
    routingPolicyV1,
    new ModulePolicyRegistry().get("competitor-intelligence"),
  ).task;
}

const noEvidence = {
  async getPerformanceEvidence() {
    return null;
  },
};

test("eligibility excludes missing vision, context, sensitivity, blocked models, and budget", async () => {
  const models = profiles();
  const adapters = new ProviderAdapterRegistry([
    new DeterministicMockProvider("mock"),
  ]);
  const cases: Array<[Partial<AiTaskRequest>, string, string]> = [
    [{ requiresVision: true, requiresJsonSchema: false, outputFormat: "text" }, "fast", "VISION_UNSUPPORTED"],
    [{ estimatedInputTokens: 40_000, requiresJsonSchema: false, outputFormat: "text" }, "fast", "CONTEXT_LIMIT_EXCEEDED"],
    [{ dataSensitivity: "confidential" }, "structured", "CONFIDENTIAL_DATA_PROVIDER_NOT_APPROVED"],
    [{ dataSensitivity: "restricted" }, "structured", "DATA_POLICY_RESTRICTION"],
    [{ excludedModels: ["structured"] }, "structured", "MODEL_EXCLUDED_BY_TASK_OR_MODULE"],
    [{ maxCostUsd: 0.00001 }, "structured", "TASK_BUDGET_EXCEEDED"],
  ];
  for (const [requestOverrides, modelId, reason] of cases) {
    const candidates = await evaluateCandidates(
      normalized(requestOverrides),
      models,
      { policy: routingPolicyV1, adapters, performance: noEvidence },
    );
    const candidate = candidates.find((item) => item.modelId === modelId)!;
    assert.equal(candidate.eligible, false);
    assert.ok(candidate.exclusionReasons.includes(reason), `${modelId}: ${reason}`);
  }
});

test("candidate selection applies calibrated scope quotas before hard task ceilings", async () => {
  const adapters = new ProviderAdapterRegistry([
    new DeterministicMockProvider("mock"),
  ]);
  const taskKindCandidates = await evaluateCandidates(
    normalized(),
    profiles(),
    {
      policy: routingPolicyV1,
      adapters,
      performance: noEvidence,
      quotaAdvisor: {
        async checkQuota(scopeType, scopeId) {
          assert.equal(scopeType, "task_kind");
          assert.equal(scopeId, "competitor-intelligence:extraction");
          return { allowed: false, failureCategory: "TASK_BUDGET_EXCEEDED" };
        },
      },
    },
  );
  assert.ok(taskKindCandidates.every((candidate) =>
    candidate.exclusionReasons.includes("TASK_BUDGET_EXCEEDED")
  ));

  const frameworkCandidates = await evaluateCandidates(
    normalized({ frameworkId: "competitor-intelligence:profile-scan" }),
    profiles(),
    {
      policy: routingPolicyV1,
      adapters,
      performance: noEvidence,
      quotaAdvisor: {
        async checkQuota(scopeType, scopeId) {
          assert.equal(scopeType, "framework");
          assert.equal(scopeId, "competitor-intelligence:profile-scan");
          return { allowed: false, failureCategory: "WORKFLOW_BUDGET_EXCEEDED" };
        },
      },
    },
  );
  assert.ok(frameworkCandidates.every((candidate) =>
    candidate.exclusionReasons.includes("WORKFLOW_BUDGET_EXCEEDED")
  ));
});

test("no eligible model returns a stored, explainable unresolved result", async () => {
  const { router, repository, adapter } = makeRouter();
  const result = await router.execute(task({ dataSensitivity: "restricted" }));
  assert.equal(result.status, "unresolved");
  assert.equal(result.routing.reasonCode, "NO_ELIGIBLE_MODEL");
  assert.equal(adapter.invocations.length, 0);
  const evidence = await repository.explainRouting(result.taskId);
  assert.ok(evidence);
  assert.ok(evidence.candidates.every((candidate) => !candidate.eligible));
});

test("Email Intake confidential tasks fail closed unless a provider profile is approved", async (t) => {
  await t.test("unapproved providers are never invoked", async () => {
    const { router, repository, adapter } = makeRouter();
    const result = await router.execute(task({
      taskId: "email-confidential-unapproved",
      moduleId: "email-intake",
      taskKind: "summarization",
      dataSensitivity: "confidential",
    }));

    assert.equal(result.status, "unresolved");
    assert.equal(result.routing.reasonCode, "NO_ELIGIBLE_MODEL");
    assert.equal(adapter.invocations.length, 0);
    const evidence = await repository.explainRouting(result.taskId);
    assert.ok(evidence);
    assert.ok(evidence.candidates.every((candidate) =>
      candidate.exclusionReasons.includes("CONFIDENTIAL_DATA_PROVIDER_NOT_APPROVED")
    ));
  });

  await t.test("fallback candidates remain limited to approved profiles", async () => {
    const modelProfiles = profiles().map((profile) =>
      profile.modelId === "structured"
        ? {
            ...profile,
            dataPolicy: {
              ...profile.dataPolicy,
              confidentialDataApproval: {
                retentionMode: "contractual" as const,
                approvalReference: "ADR-EMAIL-AI-001",
              },
            },
          }
        : profile
    );
    const { router, repository } = makeRouter({ modelProfiles });
    const result = await router.execute(task({
      taskId: "email-confidential-approved",
      moduleId: "email-intake",
      taskKind: "summarization",
      dataSensitivity: "confidential",
    }));

    assert.equal(result.status, "completed");
    assert.equal(result.selectedModelId, "structured");
    const evidence = await repository.explainRouting(result.taskId);
    assert.ok(evidence);
    assert.deepEqual(
      evidence.candidates.filter((candidate) => candidate.eligible).map((candidate) => candidate.modelId),
      ["structured"],
    );
    assert.ok(evidence.candidates
      .filter((candidate) => candidate.modelId !== "structured")
      .every((candidate) =>
        candidate.exclusionReasons.includes("CONFIDENTIAL_DATA_PROVIDER_NOT_APPROVED")
      ));
  });
});

test("hard eligibility respects a reached model concurrency limit", async () => {
  const model = {
    ...profiles()[0],
    operationalProfile: {
      ...profiles()[0].operationalProfile,
      concurrencyLimit: 1,
    },
  };
  const concurrency = new ModelConcurrencyManager();
  assert.equal(concurrency.tryAcquire(model), true);
  const candidates = await evaluateCandidates(
    normalized({ outputFormat: "text", outputSchema: undefined, requiresJsonSchema: false }),
    [model],
    {
      policy: routingPolicyV1,
      adapters: new ProviderAdapterRegistry([new DeterministicMockProvider("mock")]),
      performance: noEvidence,
      concurrency,
    },
  );
  assert.ok(candidates[0].exclusionReasons.includes("CONCURRENCY_LIMIT_REACHED"));
  concurrency.release(model);
});

test("scoring chooses a cheap fast model for economy extraction and a stronger model for high reasoning", async () => {
  const { router } = makeRouter();
  const economy = await router.execute(
    task({
      taskId: "economy-extraction",
      qualityTier: "economy",
      outputFormat: "text",
      outputSchema: undefined,
      requiresJsonSchema: false,
    }),
  );
  const high = await router.execute(
    task({
      taskId: "high-reasoning",
      taskKind: "reasoning",
      qualityTier: "high",
      outputFormat: "text",
      outputSchema: undefined,
      requiresJsonSchema: false,
    }),
  );
  assert.equal(economy.selectedModelId, "fast");
  assert.equal(high.selectedModelId, "reasoning");
});

test("module score-weight overrides are respected", async () => {
  const allZero: RoutingScoreWeights = {
    capabilityFit: 0,
    expectedQuality: 0,
    historicalSuccess: 0,
    structuredOutputReliability: 0,
    costEfficiency: 1,
    latencyFit: 0,
    operationalReliability: 0,
    modulePreference: 0,
    explorationValue: 0,
  };
  const modulePolicies = new ModulePolicyRegistry([
    {
      moduleId: "weighted-module",
      scoreWeightOverrides: allZero,
      defaultMaxCostUsd: 0.25,
    },
  ]);
  const { router } = makeRouter({ modulePolicies });
  const result = await router.execute(
    task({
      taskId: "weighted-module-task",
      moduleId: "weighted-module",
      outputFormat: "text",
      outputSchema: undefined,
      requiresJsonSchema: false,
    }),
  );
  assert.equal(result.selectedModelId, "fast");
});

test("feedback adjustment is conservative, deterministic, and bounded", () => {
  const small: PerformanceEvidence = {
    sampleCount: 1,
    successCount: 0,
    schemaPassCount: 0,
    acceptedWithoutEditsCount: 0,
    rejectionCount: 1,
    timeoutCount: 0,
    providerErrorCount: 0,
    mostRecentObservationAt: "2026-07-26T00:00:00Z",
  };
  const large = { ...small, sampleCount: 100, successCount: 0, rejectionCount: 100 };
  const now = new Date("2026-07-26T12:00:00Z");
  const first = conservativeFeedbackAdjustment(0.9, small, routingPolicyV1, now);
  const repeated = conservativeFeedbackAdjustment(0.9, small, routingPolicyV1, now);
  const strong = conservativeFeedbackAdjustment(0.9, large, routingPolicyV1, now);
  assert.equal(first, repeated);
  assert.ok(Math.abs(first) < 0.05);
  assert.ok(strong >= routingPolicyV1.feedback.maximumNegativeAdjustment);
  assert.ok(strong < first);
});

test("candidate scoring is reproducible from identical inputs", async () => {
  const adapters = new ProviderAdapterRegistry([new DeterministicMockProvider("mock")]);
  const normalizedTask = normalized();
  const options = {
    policy: routingPolicyV1,
    adapters,
    performance: noEvidence,
    now: new Date("2026-07-26T12:00:00Z"),
  };
  const first = await evaluateCandidates(normalizedTask, profiles(), options);
  const second = await evaluateCandidates(normalizedTask, profiles(), options);
  assert.deepEqual(first, second);
});

test("fallback planning prefers provider diversity over a second model from the primary provider", () => {
  const candidate = (
    providerId: string,
    modelId: string,
    totalScore: number,
  ) => ({
    providerId,
    modelId,
    eligible: true,
    exclusionReasons: [],
    componentScores: {
      capabilityFit: 1,
      expectedQuality: 1,
      historicalSuccess: 1,
      structuredOutputReliability: 1,
      costEfficiency: 1,
      latencyFit: 1,
      operationalReliability: 1,
      modulePreference: 1,
      explorationValue: 0,
    },
    estimatedCostUsd: 0.01,
    totalScore,
  }) satisfies CandidateScore;
  const candidates = [
    candidate("openai", "primary", 0.99),
    candidate("openai", "same-provider-backup", 0.98),
    candidate("anthropic", "provider-diverse-backup", 0.9),
  ];
  const normalizedTask = normalizeTaskRequest(
    task({ taskId: "provider-diverse-plan" }),
    routingPolicyV1,
    new ModulePolicyRegistry().get("competitor-intelligence"),
  );

  const plan = createExecutionPlan(
    normalizedTask.task,
    candidates,
    normalizedTask.retryPolicy,
  );

  assert.deepEqual(plan.selectedCandidate, {
    providerId: "openai",
    modelId: "primary",
  });
  assert.deepEqual(plan.fallbackCandidates, [
    {
      providerId: "anthropic",
      modelId: "provider-diverse-backup",
    },
  ]);
});

test("execution completes on the first attempt and reports exactly one telemetry event", async () => {
  const { router, telemetry } = makeRouter();
  const result = await router.execute(task({ taskId: "first-attempt" }));
  assert.equal(result.status, "completed");
  assert.equal(result.attempts.length, 1);
  assert.equal(telemetry.events.length, 1);
  assert.equal(telemetry.events[0].attempt.attemptType, "primary");
});

test("a transient timeout retries the same model within limits", async () => {
  const { router } = makeRouter({
    responses: [
      { status: "timeout", rawOutput: undefined, latencyMs: 10 },
      { status: "success", rawOutput: { ok: true }, latencyMs: 10 },
    ],
  });
  const result = await router.execute(task({ taskId: "timeout-retry" }));
  assert.equal(result.status, "completed");
  assert.deepEqual(
    result.attempts.map((attempt) => attempt.attemptType),
    ["primary", "same_model_retry"],
  );
});

test("a background timeout preserves fallback time and switches model", async () => {
  const modelProfiles = profiles().map((profile) => ({
    ...profile,
    operationalProfile: {
      ...profile.operationalProfile,
      timeoutMs: 120_000,
    },
  }));
  const { router, adapter } = makeRouter({
    modelProfiles,
    responses: [
      { status: "timeout", rawOutput: undefined, latencyMs: 120_000 },
      { status: "success", rawOutput: { ok: true }, latencyMs: 10 },
    ],
  });
  const result = await router.execute(
    task({
      taskId: "timeout-reserved-fallback",
      qualityTier: "high",
      maxLatencyMs: 240_000,
      retryPolicyOverride: {
        maxTotalAttempts: 2,
        maxAttemptsPerModel: 1,
        maxDistinctModels: 2,
        allowSameModelRetry: false,
        preferFallbackOnTimeout: true,
        maxCumulativeLatencyMs: 240_000,
        maxAttemptLatencyMs: 120_000,
        minFallbackReserveMs: 120_000,
      },
    }),
  );
  assert.equal(result.status, "completed");
  assert.deepEqual(
    result.attempts.map((attempt) => attempt.attemptType),
    ["primary", "fallback"],
  );
  assert.notEqual(result.attempts[0].modelId, result.attempts[1].modelId);
  assert.equal(adapter.invocations[0].timeoutMs, 120_000);
  assert.equal(adapter.invocations[1].timeoutMs, 120_000);
});

test("an unresolved task retains the last attempted provider and model", async () => {
  const { router } = makeRouter({
    responses: [{ status: "timeout", rawOutput: undefined, latencyMs: 10 }],
  });
  const result = await router.execute(
    task({
      taskId: "unresolved-provider-diagnostics",
      retryPolicyOverride: { maxTotalAttempts: 1 },
    }),
  );
  assert.equal(result.status, "unresolved");
  assert.equal(result.selectedProviderId, result.attempts[0].providerId);
  assert.equal(result.selectedModelId, result.attempts[0].modelId);
});

test("a deterministic provider response failure moves to fallback and preserves safe diagnostics", async () => {
  const { router } = makeRouter({
    responses: [
      {
        status: "invalid_response",
        errorCode: "invalid-response.code",
        errorMessage: `Provider rejected the response ${"x".repeat(600)}`,
        providerRequestId: "req-safe-123",
      },
      { status: "success", rawOutput: { ok: true } },
    ],
  });
  const result = await router.execute(task({ taskId: "invalid-response-fallback" }));
  assert.equal(result.status, "completed");
  assert.equal(result.attempts.length, 2);
  assert.equal(result.attempts[0].attemptType, "primary");
  assert.ok(["fallback", "quality_escalation"].includes(result.attempts[1].attemptType));
  assert.notEqual(result.attempts[0].modelId, result.attempts[1].modelId);
  assert.equal(result.attempts[0].providerErrorCode, "INVALID-RESPONSE.CODE");
  assert.equal(result.attempts[0].providerRequestId, "req-safe-123");
  assert.equal(result.attempts[0].responseCategory, "invalid_provider_response");
  assert.ok((result.attempts[0].safeErrorMessage?.length ?? 0) <= 300);
});

test("a production-shaped ComPete request reaches the Anthropic fallback after an OpenAI invalid response", async () => {
  const repository = new InMemoryRoutingRepository();
  const telemetry = new TelemetrySpy();
  const openai = new DeterministicMockProvider("openai", [
    {
      status: "invalid_response",
      rawOutput: undefined,
      errorCode: "PROVIDER_RESPONSE_INVALID",
    },
  ]);
  const anthropic = new DeterministicMockProvider("anthropic", [
    {
      status: "success",
      rawOutput: { ok: true },
    },
  ]);
  const modelProfiles = createProviderModelProfiles({
    OPENAI_API_KEY: "configured-for-test",
    ANTHROPIC_API_KEY: "configured-for-test",
  });
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(modelProfiles),
    modulePolicies: new ModulePolicyRegistry(),
    adapters: new ProviderAdapterRegistry([openai, anthropic]),
    repository,
    telemetry,
    now: () => new Date("2026-08-31T12:00:00Z"),
  });

  const result = await router.execute(
    task({
      taskId: "compete-production-fallback",
      taskKind: "research_synthesis",
      qualityTier: "high",
      latencyPreference: "background",
      expectedOutputTokens: 3_200,
      maxLatencyMs: 240_000,
      retryPolicyOverride: {
        maxTotalAttempts: 3,
        maxAttemptsPerModel: 2,
        maxDistinctModels: 2,
        allowSameModelRetry: false,
        allowFallbackModel: true,
        allowQualityEscalation: false,
        allowRepairAttempt: true,
        preferFallbackOnTimeout: true,
      },
    }),
  );

  assert.equal(result.status, "completed");
  assert.deepEqual(
    result.attempts.map(({ providerId, attemptType }) => ({ providerId, attemptType })),
    [
      { providerId: "openai", attemptType: "primary" },
      { providerId: "anthropic", attemptType: "fallback" },
    ],
  );
  assert.equal(openai.invocations.length, 1);
  assert.equal(anthropic.invocations.length, 1);
});

test("ComPete keeps a distinct-provider fallback after a failed same-model repair", async () => {
  const repository = new InMemoryRoutingRepository();
  const telemetry = new TelemetrySpy();
  const openai = new DeterministicMockProvider("openai", [
    { status: "success", rawOutput: { wrong: "primary" } },
    { status: "success", rawOutput: { wrong: "repair" } },
  ]);
  const anthropic = new DeterministicMockProvider("anthropic", [
    { status: "success", rawOutput: { ok: true } },
  ]);
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(createProviderModelProfiles({
      OPENAI_API_KEY: "configured-for-test",
      ANTHROPIC_API_KEY: "configured-for-test",
    })),
    modulePolicies: new ModulePolicyRegistry(),
    adapters: new ProviderAdapterRegistry([openai, anthropic]),
    repository,
    telemetry,
    now: () => new Date("2026-08-31T12:00:00Z"),
  });

  const result = await router.execute(task({
    taskId: "compete-repair-then-fallback",
    taskKind: "research_synthesis",
    qualityTier: "high",
    latencyPreference: "background",
    expectedOutputTokens: 3_200,
    maxLatencyMs: 240_000,
    retryPolicyOverride: {
      maxTotalAttempts: 3,
      maxAttemptsPerModel: 2,
      maxDistinctModels: 2,
      allowSameModelRetry: false,
      allowFallbackModel: true,
      allowQualityEscalation: false,
      allowRepairAttempt: true,
      preferFallbackOnTimeout: true,
    },
  }));

  assert.equal(result.status, "completed");
  assert.deepEqual(
    result.attempts.map(({ providerId, attemptType }) => ({ providerId, attemptType })),
    [
      { providerId: "openai", attemptType: "primary" },
      { providerId: "openai", attemptType: "repair" },
      { providerId: "anthropic", attemptType: "fallback" },
    ],
  );
  assert.equal(openai.invocations.length, 2);
  assert.equal(anthropic.invocations.length, 1);
});

test("Competitive Intelligence receives three total attempts while unrelated defaults stay lower", () => {
  const ci = normalizeTaskRequest(
    task({ taskId: "ci-attempt-policy" }),
    routingPolicyV1,
    new ModulePolicyRegistry().get("competitor-intelligence"),
  );
  const costLab = normalizeTaskRequest(
    task({
      taskId: "cost-attempt-policy",
      moduleId: "ai-cost-lab",
      qualityTier: "economy",
    }),
    routingPolicyV1,
    new ModulePolicyRegistry().get("ai-cost-lab"),
  );
  assert.equal(ci.retryPolicy.maxTotalAttempts, 3);
  assert.equal(costLab.retryPolicy.maxTotalAttempts, 1);
  assert.equal(routingPolicyV1.hardMaxTotalAttempts, 3);
});

test("an invalid task is rejected without invoking or retrying a provider", async () => {
  const { router, adapter } = makeRouter();
  const result = await router.execute(task({ taskId: "", instructions: "" }));
  assert.equal(result.status, "rejected");
  assert.equal(result.attempts.length, 0);
  assert.equal(adapter.invocations.length, 0);
});

test("a critical task without explicit validation is rejected before invocation", async () => {
  const { router, adapter } = makeRouter();
  const result = await router.execute(
    task({
      taskId: "critical-without-validation",
      qualityTier: "critical",
      outputFormat: "text",
      outputSchema: undefined,
      validation: undefined,
      requiresJsonSchema: false,
    }),
  );
  assert.equal(result.status, "rejected");
  assert.equal(adapter.invocations.length, 0);
});

test("schema failure falls back when repair is disabled", async () => {
  const { router } = makeRouter({
    responses: [
      { status: "success", rawOutput: { wrong: true } },
      { status: "success", rawOutput: { ok: true } },
    ],
  });
  const result = await router.execute(
    task({
      taskId: "schema-fallback",
      retryPolicyOverride: { allowRepairAttempt: false },
    }),
  );
  assert.equal(result.status, "completed");
  assert.ok(["fallback", "quality_escalation"].includes(result.attempts[1].attemptType));
  assert.notEqual(result.attempts[0].modelId, result.attempts[1].modelId);
});

test("deterministic provider rejection is not mislabeled as provider unavailable", async () => {
  const { router } = makeRouter({
    responses: [{
      status: "provider_error",
      errorCode: "PROVIDER_REQUEST_REJECTED",
      errorMessage: "The output schema is unsupported",
    }],
  });
  const result = await router.execute(
    task({
      taskId: "provider-request-rejected",
      retryPolicyOverride: { retryableFailureTypes: [] },
    }),
  );
  assert.equal(result.status, "unresolved");
  assert.equal(result.failureCode, "PROVIDER_REQUEST_REJECTED");
  assert.match(result.unresolvedReason ?? "", /deterministically rejected/i);
  assert.match(result.unresolvedReason ?? "", /said: "The output schema is unsupported"/);
});

test("repair uses a targeted call instead of repeating the original task", async () => {
  const { router, adapter } = makeRouter({
    responses: [
      { status: "success", rawOutput: '{"wrong":' },
      { status: "success", rawOutput: { ok: true } },
    ],
  });
  const result = await router.execute(task({ taskId: "repair-attempt" }));
  assert.equal(result.status, "completed");
  assert.equal(result.attempts[1].attemptType, "repair");
  assert.match(adapter.invocations[1].taskInstructions, /Repair the supplied output/);
  assert.deepEqual(adapter.invocations[1].input, {
    originalInput: "A competitor launched a new enterprise plan.",
    invalidOutput: '{"wrong":',
    validationError: "Output was not valid JSON",
  });
});

test("deterministic module validation can repair a schema-valid response", async () => {
  const { router, adapter } = makeRouter({
    responses: [
      { status: "success", rawOutput: { ok: false } },
      { status: "success", rawOutput: { ok: true } },
    ],
  });
  const result = await router.execute(
    task({
      taskId: "module-validation-repair",
      validation: {
        customValidator: (output) => ({
          passed:
            !!output &&
            typeof output === "object" &&
            (output as { ok?: unknown }).ok === true,
          message: "EXCERPT_NOT_FOUND at $.suggestions[0].excerpt",
        }),
      },
    }),
  );
  assert.equal(result.status, "completed");
  assert.deepEqual(
    result.attempts.map((attempt) => attempt.attemptType),
    ["primary", "repair"],
  );
  assert.equal(
    (adapter.invocations[1].input as { validationError?: string }).validationError,
    "EXCERPT_NOT_FOUND at $.suggestions[0].excerpt",
  );
});

test("execution stops at total-attempt, cumulative-cost, and cumulative-latency limits", async (t) => {
  await t.test("total attempts", async () => {
    const { router } = makeRouter({
      responses: [{ status: "timeout", latencyMs: 10 }],
    });
    const result = await router.execute(
      task({
        taskId: "max-attempts",
        retryPolicyOverride: { maxTotalAttempts: 1 },
      }),
    );
    assert.equal(result.attempts.length, 1);
    assert.match(result.unresolvedReason ?? "", /maximum total attempt/i);
  });

  await t.test("cumulative cost", async () => {
    const { router } = makeRouter();
    const result = await router.execute(
      task({
        taskId: "cost-limit",
        retryPolicyOverride: { maxCumulativeCostUsd: 0.000001 },
      }),
    );
    assert.equal(result.status, "unresolved");
    assert.equal(result.attempts.length, 0);
    assert.match(result.unresolvedReason ?? "", /cumulative cost/i);
  });

  await t.test("cumulative latency", async () => {
    const lowLatencyProfiles = profiles().map((profile) => ({
      ...profile,
      operationalProfile: {
        ...profile.operationalProfile,
        expectedLatencyMs: 500,
      },
    }));
    const { router } = makeRouter({
      modelProfiles: lowLatencyProfiles,
      responses: [{ status: "timeout", latencyMs: 600 }],
    });
    const result = await router.execute(
      task({
        taskId: "latency-limit",
        maxLatencyMs: 1_000,
        retryPolicyOverride: { maxCumulativeLatencyMs: 1_000 },
      }),
    );
    assert.equal(result.attempts.length, 1);
    assert.match(result.unresolvedReason ?? "", /cumulative latency/i);
  });
});

test("deterministic validation accepts structured output and rejects malformed or incomplete output", () => {
  const normalizedTask = normalized();
  const invocation = (rawOutput: unknown) => ({
    providerId: "mock",
    modelId: "structured",
    rawOutput,
    latencyMs: 1,
    status: "success" as const,
  });
  assert.equal(validateOutput(invocation({ ok: true }), normalizedTask).passed, true);
  assert.equal(validateOutput(invocation('{"ok":'), normalizedTask).failureType, "invalid_json");
  assert.equal(validateOutput(invocation({ wrong: true }), normalizedTask).failureType, "schema_validation");
});

test("competitive intelligence nullable schema branches pass through the real router validator", async () => {
  const analysisOutput = (buyingStage: unknown) => ({
    companyOverview: { summary: "Acme", topFacts: [] },
    insights: [],
    buyingStage,
  });
  const signalOutput = (matchesSignalId: string | null) => ({
    signalCandidates: [{
      statement: "Acme pricing starts at $49 per seat.",
      claimType: 1,
      confidence: 90,
      rationale: "The page states a published price.",
      relations: [{ relationType: "persona", value: "Finance teams" }],
      matchesSignalId,
      evidenceReferences: [{
        evidenceId: "evidence-1",
        evidenceSpanId: "evidence-1:span-001",
        claim: "Pricing starts at $49.",
        sourceUrl: "https://example.com/pricing",
      }],
    }],
  });
  const cases = [
    {
      taskId: "analysis-buying-stage-object",
      outputSchema: ciStructuredAnalysisSchema,
      output: analysisOutput({
        slug: CI_BUYING_STAGE_SLUGS[0],
        confidence: 90,
        excerpt: "Pricing starts at $49.",
      }),
    },
    {
      taskId: "analysis-buying-stage-null",
      outputSchema: ciStructuredAnalysisSchema,
      output: analysisOutput(null),
    },
    {
      taskId: "signal-match-id-string",
      outputSchema: ciSignalOutputSchema,
      output: signalOutput("signal-1"),
    },
    {
      taskId: "signal-match-id-null",
      outputSchema: ciSignalOutputSchema,
      output: signalOutput(null),
    },
  ];

  for (const { taskId, outputSchema, output } of cases) {
    const { router } = makeRouter({ responses: [{ rawOutput: output }] });
    const result = await router.execute(task({
      taskId,
      outputSchema,
      retryPolicyOverride: { maxTotalAttempts: 1, allowRepairAttempt: false },
    }));
    assert.equal(result.status, "completed", JSON.stringify(result.validation.checks));
    assert.equal(result.validation.passed, true);
  }
});

test("local schema validation retains constraints removed for provider compatibility", () => {
  const constrainedTask = normalized({
    outputSchema: {
      type: "object",
      required: ["scores"],
      properties: {
        scores: {
          type: "array",
          minItems: 1,
          maxItems: 2,
          items: { type: "number", minimum: 0, maximum: 100 },
        },
      },
    },
  });
  const invocation = (scores: number[]) => ({
    providerId: "mock",
    modelId: "structured",
    rawOutput: { scores },
    latencyMs: 1,
    status: "success" as const,
  });
  assert.equal(validateOutput(invocation([50]), constrainedTask).passed, true);
  assert.equal(
    validateOutput(invocation([]), constrainedTask).failureType,
    "schema_validation",
  );
  assert.equal(
    validateOutput(invocation([50, 75, 90]), constrainedTask).failureType,
    "schema_validation",
  );
  assert.equal(
    validateOutput(invocation([101]), constrainedTask).failureType,
    "schema_validation",
  );
});

test("local schema validation enforces allowed shapes and additional properties", () => {
  const shapedTask = normalized({
    outputSchema: {
      anyOf: [
        {
          type: "object",
          required: ["kind", "value"],
          additionalProperties: false,
          properties: {
            kind: { type: "string", enum: ["scalar"] },
            value: { type: "string" },
          },
        },
        {
          type: "object",
          required: ["kind", "value"],
          additionalProperties: false,
          properties: {
            kind: { type: "string", enum: ["list"] },
            value: { type: "array", items: { type: "string" } },
          },
        },
      ],
    },
  });
  const invocation = (rawOutput: unknown) => ({
    providerId: "mock",
    modelId: "structured",
    rawOutput,
    latencyMs: 1,
    status: "success" as const,
  });
  assert.equal(
    validateOutput(invocation({ kind: "scalar", value: "ok" }), shapedTask).passed,
    true,
  );
  assert.equal(
    validateOutput(
      invocation({ kind: "scalar", value: ["wrong"] }),
      shapedTask,
    ).failureType,
    "schema_validation",
  );
  assert.equal(
    validateOutput(
      invocation({ kind: "scalar", value: "ok", extra: true }),
      shapedTask,
    ).failureType,
    "schema_validation",
  );
});

test("warning validators are returned without rejecting an otherwise valid output", () => {
  const normalizedTask = normalized({
    validation: { customValidatorId: "warning-only" },
  });
  const result = validateOutput(
    {
      providerId: "mock",
      modelId: "structured",
      rawOutput: { ok: true },
      latencyMs: 1,
      status: "success",
    },
    normalizedTask,
    new Map([
      [
        "warning-only",
        () => ({ passed: true, warning: true, message: "Review evidence coverage" }),
      ],
    ]),
  );
  assert.equal(result.passed, true);
  assert.equal(result.checks.at(-1)?.severity, "warning");
});

test("semantic validation is gated by quality tier and additional budget", () => {
  const economy = normalized({
    qualityTier: "economy",
    validation: {
      semanticValidation: { enabled: true, maxAdditionalCostUsd: 0.01 },
    },
  });
  const high = normalized({
    qualityTier: "high",
    maxCostUsd: 0.5,
    validation: {
      semanticValidation: { enabled: true, maxAdditionalCostUsd: 0.01 },
    },
  });
  assert.equal(shouldUseSemanticValidation(economy, 0), false);
  assert.equal(shouldUseSemanticValidation(high, 0.1), true);
  assert.equal(shouldUseSemanticValidation(high, high.maxCostUsd), false);
});

test("provider health degrades gradually and marks sustained failure unavailable", () => {
  const monitor = new ProviderHealthMonitor();
  for (let index = 0; index < 5; index += 1) {
    monitor.record({
      providerId: "mock",
      modelId: "fast",
      rawOutput: undefined,
      latencyMs: 100,
      status: "timeout",
    });
  }
  const health = monitor.values.get("mock");
  assert.equal(health?.status, "unavailable");
  assert.equal(health?.recentTimeoutRate, 1);
});

test("feedback records accepted, edited, and rejected outcomes and updates evidence", async () => {
  const repository = new InMemoryRoutingRepository();
  const { router } = makeRouter({ repository });
  const outcomes = ["accepted", "accepted_with_edits", "rejected"] as const;
  for (const [index, outcome] of outcomes.entries()) {
    const result = await router.execute(task({ taskId: `feedback-${index}` }));
    await router.submitFeedback({
      taskId: result.taskId,
      feedbackToken: result.feedbackToken!,
      moduleId: result.moduleId,
      outcome,
      scores: { correctness: outcome === "rejected" ? 1 : 4 },
      reasonCodes: outcome === "rejected" ? ["factually_incorrect"] : undefined,
    });
  }
  assert.deepEqual(repository.feedback.map((item) => item.outcome), outcomes);
  const evidence = await repository.getPerformanceEvidence(
    normalized(),
    profiles().find((profile) => profile.modelId === "structured")!,
  );
  assert.ok(evidence);
  assert.equal(evidence.rejectionCount, 1);
  assert.equal(evidence.sampleCount, 3);
});

test("telemetry failure does not fail the task", async () => {
  const telemetry = new TelemetrySpy(false);
  const { router } = makeRouter({ telemetry });
  const result = await router.execute(task({ taskId: "telemetry-failure" }));
  assert.equal(result.status, "completed");
  assert.equal(telemetry.events.length, 1);
});

test("telemetry distinguishes primary, fallback, and repair attempts", async () => {
  const telemetry = new TelemetrySpy();
  const { router } = makeRouter({
    telemetry,
    responses: [
      { rawOutput: '{"broken":' },
      { rawOutput: { ok: true } },
      { rawOutput: { wrong: true } },
      { rawOutput: { ok: true } },
    ],
  });
  await router.execute(task({ taskId: "telemetry-repair" }));
  await router.execute(
    task({
      taskId: "telemetry-fallback",
      retryPolicyOverride: { allowRepairAttempt: false },
    }),
  );
  const types = telemetry.events.map((event) => event.attempt.attemptType);
  assert.ok(types.includes("primary"));
  assert.ok(types.includes("repair"));
  assert.ok(types.some((type) => type === "fallback" || type === "quality_escalation"));
});

test("Cost Lab attempt telemetry contains routing metadata but no prompt or response text", async () => {
  const originalFetch = globalThis.fetch;
  let posted: Record<string, unknown> | undefined;
  globalThis.fetch = async (_input, init) => {
    posted = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ event_id: "usage-event-1" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const telemetry = createCostLabRoutingTelemetry({
      endpoint: "https://cost-lab.invalid",
      apiKey: "test-key",
      retries: 0,
    });
    const normalizedTask = normalized({
      taskId: "privacy-telemetry",
      input: "PRIVATE_INPUT_MARKER",
      instructions: "PRIVATE_PROMPT_MARKER",
    });
    await telemetry.reportAttempt({
      task: normalizedTask,
      attempt: {
        attemptNumber: 1,
        attemptType: "primary",
        providerId: "mock",
        modelId: "structured",
        status: "success",
        validationPassed: true,
        latencyMs: 5,
      },
      invocation: {
        providerId: "mock",
        modelId: "structured",
        rawOutput: "PRIVATE_OUTPUT_MARKER",
        parsedOutput: { secret: "PRIVATE_PARSED_OUTPUT_MARKER" },
        inputTokens: 10,
        outputTokens: 4,
        latencyMs: 5,
        status: "success",
      },
      policyVersion: "1.0.0",
      routingReasonCode: "BEST_POLICY_SCORE",
      completedAt: "2026-07-29T12:00:00.000Z",
    });
    const serialized = JSON.stringify(posted);
    assert.doesNotMatch(serialized, /PRIVATE_(?:INPUT|PROMPT|OUTPUT|PARSED_OUTPUT)_MARKER/);
    assert.match(serialized, /routing_policy_version/);
    assert.match(serialized, /attempt_type/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Competitor Intelligence workflow routes independent steps and reflects feedback conservatively", async () => {
  const repository = new InMemoryRoutingRepository();
  const { router, telemetry } = makeRouter({ repository });
  const steps: Array<[string, AiTaskRequest["taskKind"], AiTaskRequest["qualityTier"]]> = [
    ["extract", "extraction", "economy"],
    ["classify", "classification", "standard"],
    ["implications", "reasoning", "high"],
  ];
  const results = [];
  for (const [step, taskKind, qualityTier] of steps) {
    const result = await router.execute(
      task({
        taskId: `ci-${step}`,
        workflowId: "ci-daily-scan",
        taskKind,
        qualityTier,
      }),
    );
    results.push(result);
    assert.equal(result.validation.passed, true);
  }
  const strategic = results[2];
  await router.submitFeedback({
    taskId: strategic.taskId,
    feedbackToken: strategic.feedbackToken!,
    moduleId: strategic.moduleId,
    outcome: "accepted_with_edits",
    scores: {
      correctness: 4,
      completeness: 3,
      usefulness: 4,
      formatCompliance: 5,
    },
    reasonCodes: ["missed_key_signal"],
  });
  const future = await router.execute(
    task({
      taskId: "ci-implications-future",
      workflowId: "ci-daily-scan-next",
      taskKind: "reasoning",
      qualityTier: "high",
    }),
  );
  const explanation = await router.explainRouting(future.taskId);
  const selected = explanation?.candidates.find(
    (candidate) =>
      candidate.providerId === future.selectedProviderId &&
      candidate.modelId === future.selectedModelId,
  );
  assert.ok(selected);
  assert.ok(Math.abs(selected.feedbackAdjustment ?? 0) < 0.05);
  assert.equal(telemetry.events.length, 4);
});

test("mock providers receive idempotency keys and never require paid API calls", async () => {
  const seen: ModelInvocationRequest[] = [];
  const { router } = makeRouter({
    responses: [
      (request) => {
        seen.push(request);
        return { rawOutput: { ok: true } };
      },
    ],
  });
  await router.execute(task({ taskId: "idempotency-test" }));
  assert.match(seen[0].idempotencyKey, /^idempotency-test:1:primary$/);
});

function twoProviderRouter(
  google: ConstructorParameters<typeof DeterministicMockProvider>[1],
  openaiResponses: ConstructorParameters<typeof DeterministicMockProvider>[1],
  keys: Record<string, string> = { GEMINI_API_KEY: "test", OPENAI_API_KEY: "test" },
) {
  const googleAdapter = new DeterministicMockProvider("google", google);
  const openaiAdapter = new DeterministicMockProvider("openai", openaiResponses);
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(createProviderModelProfiles(keys)),
    modulePolicies: new ModulePolicyRegistry(),
    adapters: new ProviderAdapterRegistry([googleAdapter, openaiAdapter]),
    repository: new InMemoryRoutingRepository(),
    telemetry: new TelemetrySpy(),
    now: () => new Date("2026-08-31T12:00:00Z"),
  });
  return { router, googleAdapter, openaiAdapter };
}

test("an economy Competitive Intelligence task falls through to a paid model when the free tier is rate limited", async () => {
  const { router, googleAdapter, openaiAdapter } = twoProviderRouter(
    [{ status: "provider_error", errorCode: "PROVIDER_RATE_LIMIT", errorMessage: "429" }],
    [{ status: "success", rawOutput: { ok: true } }],
  );
  const result = await router.execute(task({ taskId: "economy-rate-limit", qualityTier: "economy" }));
  assert.equal(result.status, "completed");
  assert.deepEqual(result.attempts.map((a) => [a.providerId, a.attemptType]), [
    ["google", "primary"],
    ["openai", "fallback"],
  ]);
  assert.equal(googleAdapter.invocations.length, 1);
  assert.equal(openaiAdapter.invocations.length, 1);
});

test("economy tasks outside Competitive Intelligence still make a single attempt", () => {
  const costLab = normalizeTaskRequest(
    task({ taskId: "cost-lab-single", moduleId: "ai-cost-lab", qualityTier: "economy" }),
    routingPolicyV1,
    new ModulePolicyRegistry().get("ai-cost-lab"),
  );
  assert.equal(costLab.retryPolicy.allowFallbackModel, false);
});

test("a refused credential takes the provider out of the rest of the run", async () => {
  const { router, openaiAdapter } = twoProviderRouter(
    [{ status: "provider_error", errorCode: "PROVIDER_AUTH_ERROR", errorMessage: "401" }],
    [{ status: "success", rawOutput: { ok: true } }],
    { OPENAI_API_KEY: "test", ANTHROPIC_API_KEY: "test", GEMINI_API_KEY: "test" },
  );
  const result = await router.execute(task({ taskId: "auth-drops-provider", qualityTier: "economy" }));
  assert.equal(result.status, "completed");
  assert.equal(result.attempts[0].providerId, "google");
  assert.notEqual(result.attempts[1].providerId, "google");
  assert.equal(openaiAdapter.invocations.length, 1);
});

test("providers get headroom beyond the planned answer size, and a repair after a cut-off gets more and thinks less", async () => {
  const seen: Array<{ maxOutputTokens?: number; reasoningEffort?: string }> = [];
  const adapter = new DeterministicMockProvider("mock", [
    { status: "invalid_response", errorCode: "PROVIDER_RESPONSE_INCOMPLETE", rawOutput: '{"ok":' },
    { status: "success", rawOutput: { ok: true } },
  ]);
  const original = adapter.invoke.bind(adapter);
  adapter.invoke = async (request) => {
    seen.push({ maxOutputTokens: request.maxOutputTokens, reasoningEffort: request.reasoningEffort });
    return original(request);
  };
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(profiles()),
    modulePolicies: new ModulePolicyRegistry(),
    adapters: new ProviderAdapterRegistry([adapter]),
    repository: new InMemoryRoutingRepository(),
    telemetry: new TelemetrySpy(),
    now: () => new Date("2026-07-26T12:00:00Z"),
  });
  const result = await router.execute(task({ taskId: "cutoff-repair", taskKind: "research_synthesis", expectedOutputTokens: 1_000 }));
  assert.equal(result.status, "completed");
  assert.deepEqual(seen.map((item) => item.maxOutputTokens), [2_000, 3_000]);
  assert.deepEqual(seen.map((item) => item.reasoningEffort), [undefined, "low"]);
});

test("a provider that just rate limited is skipped while another is eligible, then returns after the cooldown", async () => {
  const at = new Date("2026-08-31T12:00:00Z");
  const monitor = new ProviderHealthMonitor();
  monitor.record(
    { providerId: "google", modelId: "gemini-3.1-flash-lite", status: "provider_error", errorCode: "PROVIDER_RATE_LIMIT", latencyMs: 5 } as never,
    at,
  );
  const build = (nowIso: string) => {
    const google = new DeterministicMockProvider("google", [{ status: "success", rawOutput: { ok: true } }]);
    const openai = new DeterministicMockProvider("openai", [{ status: "success", rawOutput: { ok: true } }]);
    const router = new SharedAiReasoningRouter({
      policy: routingPolicyV1,
      models: new StaticModelRegistry(createProviderModelProfiles({ GEMINI_API_KEY: "test", OPENAI_API_KEY: "test" })),
      modulePolicies: new ModulePolicyRegistry(),
      adapters: new ProviderAdapterRegistry([google, openai]),
      repository: new InMemoryRoutingRepository(),
      telemetry: new TelemetrySpy(),
      providerHealth: monitor.values,
      now: () => new Date(nowIso),
    });
    return { router, google, openai };
  };
  const during = build("2026-08-31T12:00:30Z");
  const first = await during.router.execute(task({ taskId: "cooldown-1", qualityTier: "economy" }));
  assert.equal(first.attempts[0].providerId, "openai");
  assert.equal(during.google.invocations.length, 0);
  const after = build("2026-08-31T12:05:00Z");
  const second = await after.router.execute(task({ taskId: "cooldown-2", qualityTier: "economy" }));
  assert.equal(second.attempts[0].providerId, "google");
});

test("an exhausted Worker call allowance fails fast: no retry, no fallback, and it does not hurt provider health", async () => {
  const exhausted = {
    status: "provider_error" as const,
    errorCode: "PROVIDER_NETWORK_ERROR",
    errorMessage: "Too many subrequests by single Worker invocation.",
  };
  const monitor = new ProviderHealthMonitor();
  const google = new DeterministicMockProvider("google", [exhausted]);
  const openai = new DeterministicMockProvider("openai", [{ status: "success", rawOutput: { ok: true } }]);
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(createProviderModelProfiles({ GEMINI_API_KEY: "test", OPENAI_API_KEY: "test" })),
    modulePolicies: new ModulePolicyRegistry(),
    adapters: new ProviderAdapterRegistry([google, openai]),
    repository: new InMemoryRoutingRepository(),
    telemetry: new TelemetrySpy(),
    providerHealth: monitor.values,
    providerHealthMonitor: monitor,
    now: () => new Date("2026-08-31T12:00:00Z"),
  });
  const result = await router.execute(task({ taskId: "subrequests", qualityTier: "economy" }));
  assert.equal(result.status, "unresolved");
  assert.equal(result.attempts.length, 1);
  assert.equal(result.attempts[0].failureCategory, "WORKER_SUBREQUEST_LIMIT");
  assert.equal(openai.invocations.length, 0);
  assert.equal(monitor.values.size, 0);
});
