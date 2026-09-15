import { z } from "zod";
import type {
  AiTaskRequest,
  ModuleAiPolicy,
  NormalizedAiTaskRequest,
  RetryPolicy,
} from "./contracts";
import { taskKinds } from "./contracts";
import type { RoutingPolicy } from "./routing-policy";

const taskRequestShape = z.object({
  taskId: z.string().min(3).max(160),
  projectId: z.string().min(1).max(80).optional(),
  moduleId: z.string().min(1).max(120),
  frameworkId: z.string().min(1).max(160).optional(),
  workflowId: z.string().min(1).max(160).optional(),
  taskKind: z.enum(taskKinds),
  input: z.unknown(),
  instructions: z.string().min(1).max(20_000),
  outputFormat: z.enum(["text", "json", "structured"]).optional(),
  qualityTier: z.enum(["economy", "standard", "high", "critical"]).optional(),
  latencyPreference: z.enum(["interactive", "normal", "background"]).optional(),
  dataSensitivity: z.enum(["public", "internal", "confidential", "restricted"]).optional(),
  estimatedInputTokens: z.number().int().positive().max(10_000_000).optional(),
  expectedOutputTokens: z.number().int().positive().max(1_000_000).optional(),
  maxCostUsd: z.number().positive().optional(),
  maxLatencyMs: z.number().int().positive().optional(),
  requiresTools: z.array(z.string().min(1).max(120)).max(20).optional(),
  preferredProviders: z.array(z.string().min(1).max(80)).max(20).optional(),
  excludedProviders: z.array(z.string().min(1).max(80)).max(20).optional(),
  preferredModels: z.array(z.string().min(1).max(160)).max(30).optional(),
  excludedModels: z.array(z.string().min(1).max(160)).max(30).optional(),
  policyTags: z.array(z.string().min(1).max(80)).max(30).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

export class TaskRequestValidationError extends Error {
  readonly code = "TASK_VALIDATION_FAILED";

  constructor(public readonly details: unknown) {
    super("The AI task request is invalid");
  }
}

function estimateInputTokens(input: unknown) {
  let serialized = "";
  try {
    serialized = typeof input === "string" ? input : JSON.stringify(input);
  } catch {
    throw new TaskRequestValidationError({ input: ["Input must be JSON-serializable"] });
  }
  return Math.max(1, Math.ceil(serialized.length / 4));
}

function stricterRetryPolicy(base: RetryPolicy, override?: Partial<RetryPolicy>): RetryPolicy {
  if (!override) return base;
  const retryable = override.retryableFailureTypes
    ? base.retryableFailureTypes.filter((type) => override.retryableFailureTypes?.includes(type))
    : base.retryableFailureTypes;
  const optionalMin = (baseValue?: number, overrideValue?: number) =>
    overrideValue == null ? baseValue : baseValue == null ? overrideValue : Math.min(baseValue, overrideValue);
  return {
    maxTotalAttempts: Math.min(base.maxTotalAttempts, override.maxTotalAttempts ?? base.maxTotalAttempts),
    maxAttemptsPerModel: Math.min(
      base.maxAttemptsPerModel,
      override.maxAttemptsPerModel ?? base.maxAttemptsPerModel,
    ),
    maxDistinctModels: Math.min(
      base.maxDistinctModels,
      override.maxDistinctModels ?? base.maxDistinctModels,
    ),
    allowSameModelRetry: base.allowSameModelRetry && (override.allowSameModelRetry ?? true),
    allowFallbackModel: base.allowFallbackModel && (override.allowFallbackModel ?? true),
    allowQualityEscalation:
      base.allowQualityEscalation && (override.allowQualityEscalation ?? true),
    allowRepairAttempt: base.allowRepairAttempt && (override.allowRepairAttempt ?? true),
    preferFallbackOnTimeout:
      override.preferFallbackOnTimeout ?? base.preferFallbackOnTimeout,
    retryableFailureTypes: retryable,
    maxCumulativeCostUsd: optionalMin(
      base.maxCumulativeCostUsd,
      override.maxCumulativeCostUsd,
    ),
    maxCumulativeLatencyMs: optionalMin(
      base.maxCumulativeLatencyMs,
      override.maxCumulativeLatencyMs,
    ),
    maxAttemptLatencyMs: optionalMin(
      base.maxAttemptLatencyMs,
      override.maxAttemptLatencyMs,
    ),
    minFallbackReserveMs: optionalMin(
      base.minFallbackReserveMs,
      override.minFallbackReserveMs,
    ),
  };
}

function applyModuleRetryAllowance(
  base: RetryPolicy,
  override: Partial<RetryPolicy> | undefined,
  hardMaxTotalAttempts: number,
): RetryPolicy {
  if (!override) return base;
  const maxTotalAttempts = Math.min(
    hardMaxTotalAttempts,
    Math.max(base.maxTotalAttempts, override.maxTotalAttempts ?? base.maxTotalAttempts),
  );
  return {
    ...base,
    maxTotalAttempts,
    maxAttemptsPerModel: Math.min(
      maxTotalAttempts,
      Math.max(base.maxAttemptsPerModel, override.maxAttemptsPerModel ?? base.maxAttemptsPerModel),
    ),
    maxDistinctModels: Math.min(
      maxTotalAttempts,
      Math.max(base.maxDistinctModels, override.maxDistinctModels ?? base.maxDistinctModels),
    ),
    allowSameModelRetry:
      base.allowSameModelRetry || override.allowSameModelRetry === true,
    allowFallbackModel:
      base.allowFallbackModel || override.allowFallbackModel === true,
    allowQualityEscalation:
      base.allowQualityEscalation || override.allowQualityEscalation === true,
    allowRepairAttempt:
      base.allowRepairAttempt || override.allowRepairAttempt === true,
    preferFallbackOnTimeout:
      override.preferFallbackOnTimeout ?? base.preferFallbackOnTimeout,
    maxCumulativeCostUsd:
      override.maxCumulativeCostUsd ?? base.maxCumulativeCostUsd,
    maxCumulativeLatencyMs:
      override.maxCumulativeLatencyMs ?? base.maxCumulativeLatencyMs,
    maxAttemptLatencyMs:
      override.maxAttemptLatencyMs ?? base.maxAttemptLatencyMs,
    minFallbackReserveMs:
      override.minFallbackReserveMs ?? base.minFallbackReserveMs,
  };
}

export function normalizeTaskRequest<TInput>(
  request: AiTaskRequest<TInput>,
  policy: RoutingPolicy,
  modulePolicy?: ModuleAiPolicy,
): { task: NormalizedAiTaskRequest<TInput>; retryPolicy: RetryPolicy } {
  const parsed = taskRequestShape.safeParse(request);
  if (!parsed.success) {
    throw new TaskRequestValidationError(parsed.error.flatten());
  }
  if (modulePolicy?.allowedTaskKinds && !modulePolicy.allowedTaskKinds.includes(request.taskKind)) {
    throw new TaskRequestValidationError({
      taskKind: [`Task kind ${request.taskKind} is not allowed for module ${request.moduleId}`],
    });
  }

  const qualityTier = request.qualityTier ?? modulePolicy?.defaultQualityTier ?? "standard";
  const tier = policy.qualityTiers[qualityTier];
  const moduleCost = modulePolicy?.defaultMaxCostUsd ?? tier.maxCostUsd;
  const requestedCost = request.maxCostUsd ?? moduleCost;
  const maxCostUsd = Math.min(requestedCost, moduleCost, tier.maxCostUsd, policy.absoluteMaxCostUsd);
  const maxLatencyMs = Math.min(
    request.maxLatencyMs ?? tier.maxLatencyMs,
    tier.maxLatencyMs,
    policy.absoluteMaxLatencyMs,
  );
  const outputFormat = request.outputFormat ?? (request.outputSchema ? "structured" : "text");
  const validation = {
    requireNonEmpty: true,
    schema: request.validation?.schema ?? request.outputSchema,
    citationRequirement: request.requiresCitations ? "required" as const : "none" as const,
    ...request.validation,
  };
  if (
    qualityTier === "critical" &&
    !request.outputSchema &&
    !request.validation?.schema &&
    !request.validation?.requiredFields?.length &&
    !request.validation?.customValidatorId &&
    !request.validation?.customValidator &&
    request.validation?.minimumLength == null &&
    request.validation?.maximumLength == null &&
    !request.requiresCitations
  ) {
    throw new TaskRequestValidationError({
      validation: ["Critical tasks require an explicit deterministic validation rule"],
    });
  }
  if (tier.requireExplicitValidation && !validation.schema && !validation.requiredFields) {
    validation.requireNonEmpty = true;
  }

  let retryPolicy = applyModuleRetryAllowance(
    tier.retryPolicy,
    modulePolicy?.retryPolicy,
    policy.hardMaxTotalAttempts,
  );
  retryPolicy = stricterRetryPolicy(retryPolicy, request.retryPolicyOverride);
  retryPolicy = {
    ...retryPolicy,
    maxCumulativeCostUsd: Math.min(
      retryPolicy.maxCumulativeCostUsd ?? maxCostUsd,
      maxCostUsd,
    ),
    maxCumulativeLatencyMs: Math.min(
      retryPolicy.maxCumulativeLatencyMs ?? maxLatencyMs,
      maxLatencyMs,
    ),
  };

  return {
    task: {
      ...request,
      projectId: request.projectId ?? "pmm-os",
      workflowId: request.workflowContext?.workflowId ?? request.workflowId ?? request.taskKind,
      outputFormat,
      qualityTier,
      latencyPreference:
        request.latencyPreference ?? modulePolicy?.defaultLatencyPreference ?? "normal",
      dataSensitivity: request.dataSensitivity ?? "internal",
      estimatedInputTokens: request.estimatedInputTokens ?? estimateInputTokens(request.input),
      expectedOutputTokens: request.expectedOutputTokens ?? tier.expectedOutputTokens,
      maxCostUsd,
      maxLatencyMs,
      requiresTools: request.requiresTools ?? [],
      requiresVision: request.requiresVision ?? false,
      requiresLongContext: request.requiresLongContext ?? false,
      requiresJsonSchema: request.requiresJsonSchema ?? outputFormat === "structured",
      requiresCitations: request.requiresCitations ?? false,
      preferredProviders: [
        ...(modulePolicy?.preferredProviders ?? []),
        ...(request.preferredProviders ?? []),
      ],
      excludedProviders: [
        ...(modulePolicy?.excludedProviders ?? []),
        ...(request.excludedProviders ?? []),
      ],
      preferredModels: [
        ...(modulePolicy?.preferredModels ?? []),
        ...(request.preferredModels ?? []),
      ],
      excludedModels: [
        ...(modulePolicy?.excludedModels ?? []),
        ...(request.excludedModels ?? []),
      ],
      policyTags: [...(modulePolicy?.policyTags ?? []), ...(request.policyTags ?? [])],
      validation,
      metadata: request.metadata ?? {},
    },
    retryPolicy,
  };
}
