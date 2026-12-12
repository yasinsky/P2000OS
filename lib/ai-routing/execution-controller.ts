import type { ModelInvocationRequest, ModelInvocationResult } from "../ai-providers/adapter";
import type { ProviderAdapterRegistry } from "../ai-providers/registry";
import type { AiRoutingTelemetry } from "../ai-telemetry/cost-lab-adapter";
import { noopAiTaskTrace, type AiTaskTrace } from "../ai-telemetry/task-tracing";
import type {
  AiTaskResult,
  AttemptType,
  CandidateScore,
  ExecutionPlan,
  ModelProfile,
  NormalizedAiTaskRequest,
  TaskAttemptSummary,
  FailureCode,
} from "./contracts";
import type { ModelRegistry } from "./model-registry";
import {
  type CustomValidator,
  validateOutput,
} from "./output-validator";
import type { RoutingRepository } from "./repository";
import type { RoutingPolicy } from "./routing-policy";
import type { ProviderHealthMonitor } from "./provider-health";
import type { ModelConcurrencyManager } from "./concurrency-manager";

export interface ExecutionControllerDependencies {
  models: ModelRegistry;
  adapters: ProviderAdapterRegistry;
  repository: RoutingRepository;
  telemetry: AiRoutingTelemetry;
  policy: RoutingPolicy;
  customValidators?: Map<string, CustomValidator>;
  providerHealthMonitor?: ProviderHealthMonitor;
  concurrency?: ModelConcurrencyManager;
}

type NextAttempt = {
  providerId: string;
  modelId: string;
  type: AttemptType;
  retryReason?: string;
  repairSource?: unknown;
  repairValidationMessage?: string;
};

export function actualEstimatedCost(result: ModelInvocationResult, model: ModelProfile) {
  const uncachedTokens = result.inputTokens ?? 0;
  const cachedTokens = result.cachedInputTokens ?? 0;
  const outputTokens = result.outputTokens ?? 0;
  const profile = model.costProfile;
  if (
    profile.inputUsdPerMillionTokens == null &&
    profile.cachedInputUsdPerMillionTokens == null &&
    profile.outputUsdPerMillionTokens == null &&
    profile.fixedRequestCostUsd == null
  ) {
    return undefined;
  }
  return (
    (profile.fixedRequestCostUsd ?? 0) +
    (uncachedTokens / 1_000_000) * (profile.inputUsdPerMillionTokens ?? 0) +
    (cachedTokens / 1_000_000) *
      (profile.cachedInputUsdPerMillionTokens ?? profile.inputUsdPerMillionTokens ?? 0) +
    (outputTokens / 1_000_000) * (profile.outputUsdPerMillionTokens ?? 0)
  );
}

function syntheticProviderError(
  providerId: string,
  modelId: string,
  startedAt: number,
  error: unknown,
): ModelInvocationResult {
  return {
    providerId,
    modelId,
    rawOutput: undefined,
    latencyMs: Date.now() - startedAt,
    status: "provider_error",
    errorCode: "PROVIDER_INVOCATION_THROWN",
    errorMessage: error instanceof Error ? error.message : "Unknown provider error",
  };
}

function safeProviderCode(value?: string) {
  if (!value) return undefined;
  const normalized = value.toUpperCase().replace(/[^A-Z0-9_.:-]/g, "_").slice(0, 120);
  return normalized || undefined;
}

function safeProviderMessage(value?: string) {
  if (!value) return undefined;
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|key|token)[-_][A-Za-z0-9_-]{8,}\b/gi, "[redacted]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300) || undefined;
}

function safeProviderRequestId(value?: string) {
  if (!value || !/^[A-Za-z0-9_.:-]{1,160}$/.test(value)) return undefined;
  return value;
}

function failureCode(failureType?: string) {
  switch (failureType) {
    case "timeout":
      return "PROVIDER_TIMEOUT";
    case "rate_limit":
      return "PROVIDER_RATE_LIMIT";
    case "subrequest_limit":
      return "WORKER_SUBREQUEST_LIMIT";
    case "authentication_failure":
      return "PROVIDER_AUTH_ERROR";
    case "request_rejected":
      return "PROVIDER_REQUEST_REJECTED";
    case "invalid_json":
      return "OUTPUT_PARSE_FAILED";
    case "schema_validation":
      return "OUTPUT_SCHEMA_FAILED";
    case "incomplete_output":
    case "module_validation":
      return "OUTPUT_QUALITY_FAILED";
    default:
      return "PROVIDER_UNAVAILABLE";
  }
}

const PROVIDER_SIDE_FAILURES = new Set<string>([
  "timeout", "rate_limit", "authentication_failure", "request_rejected", "temporary_provider_failure", "subrequest_limit",
]);

function publicFailureReason(failureType?: string) {
  switch (failureType) {
    case "timeout":
      return "The provider timed out and the retry policy was exhausted.";
    case "rate_limit":
      return "The provider rate limit prevented a successful attempt.";
    case "subrequest_limit":
      return "This request used up its allowance of outbound calls, so no further model call could be made.";
    case "authentication_failure":
      return "Provider authentication or authorization failed.";
    case "request_rejected":
      return "The provider deterministically rejected the request.";
    case "refusal":
      return "The provider refused the request.";
    case "invalid_provider_response":
      return "The provider returned an invalid response.";
    case "invalid_json":
      return "The output could not be parsed as the requested format.";
    case "schema_validation":
      return "The output did not satisfy the required schema.";
    case "incomplete_output":
      return "The provider returned an incomplete output.";
    case "module_validation":
      return "The output failed deterministic quality validation.";
    default:
      return "No provider attempt produced an acceptable result.";
  }
}

function buildResult(input: {
  task: NormalizedAiTaskRequest;
  plan: ExecutionPlan;
  policyVersion: string;
  attempts: TaskAttemptSummary[];
  status: AiTaskResult["status"];
  validation: AiTaskResult["validation"];
  feedbackToken: string;
  output?: unknown;
  warnings?: string[];
  unresolvedReason?: string;
  failureCode?: FailureCode;
  selectedProviderId?: string;
  selectedModelId?: string;
  estimatedCostUsd: number;
  providerReportedCostUsd: number;
  latencyMs: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}): AiTaskResult {
  return {
    taskId: input.task.taskId,
    moduleId: input.task.moduleId,
    status: input.status,
    output: input.output,
    warnings: input.warnings?.length ? input.warnings : undefined,
    selectedProviderId: input.selectedProviderId,
    selectedModelId: input.selectedModelId,
    attempts: input.attempts,
    validation: input.validation,
    routing: {
      policyVersion: input.policyVersion,
      reasonCode: input.plan.routingReasonCode,
      explanation: input.plan.routingExplanation,
    },
    usage: {
      inputTokens: input.inputTokens,
      cachedInputTokens: input.cachedInputTokens,
      outputTokens: input.outputTokens,
      estimatedCostUsd: input.estimatedCostUsd,
      providerReportedCostUsd: input.providerReportedCostUsd || undefined,
      latencyMs: input.latencyMs,
    },
    unresolvedReason: input.unresolvedReason,
    failureCode: input.failureCode,
    feedbackToken: input.feedbackToken,
  };
}

export class ExecutionController {
  constructor(private readonly dependencies: ExecutionControllerDependencies) {}

  async execute(
    task: NormalizedAiTaskRequest,
    plan: ExecutionPlan,
    candidates: CandidateScore[],
    feedbackToken: string,
    trace: AiTaskTrace = noopAiTaskTrace,
  ): Promise<AiTaskResult> {
    const attempts: TaskAttemptSummary[] = [];
    const attemptsByModel = new Map<string, number>();
    const distinctModels = new Set<string>();
    const plannedFallbackCandidates = [...plan.fallbackCandidates];
    const fallbackQueue = [...plannedFallbackCandidates];
    let next: NextAttempt = { ...plan.selectedCandidate, type: "primary" };
    let cumulativeEstimatedCost = 0;
    let cumulativeReportedCost = 0;
    let cumulativeLatencyMs = 0;
    let inputTokens = 0;
    let cachedInputTokens = 0;
    let outputTokens = 0;
    let latestChecks: AiTaskResult["validation"]["checks"] = [];
    let latestFailureType: string | undefined;
    let latestValidationMessage: string | undefined;
    let repairUsed = false;
    let lastOutput: unknown;
    let limitReason: string | undefined;
    let limitFailureCode: FailureCode | undefined;
    // A provider whose credentials were refused fails every model it serves; skip it for the rest of this run.
    const deadProviders = new Set<string>();

    const maxTotalAttempts = Math.min(
      this.dependencies.policy.hardMaxTotalAttempts,
      plan.retryPolicy.maxTotalAttempts,
    );
    const takeFallbackCandidate = () => {
      const hasAttemptBudget = (providerId: string, modelId: string) =>
        (attemptsByModel.get(`${providerId}/${modelId}`) ?? 0) <
        plan.retryPolicy.maxAttemptsPerModel;
      const usable = (providerId: string, modelId: string) =>
        !deadProviders.has(providerId) && hasAttemptBudget(providerId, modelId);
      let queued = fallbackQueue.shift();
      while (queued && !usable(queued.providerId, queued.modelId)) {
        queued = fallbackQueue.shift();
      }
      if (queued) return queued;

      // A fallback may have been borrowed for a repair attempt. That repair must
      // not consume the model's only fallback-labelled execution opportunity.
      return plannedFallbackCandidates.find((candidate) =>
        usable(candidate.providerId, candidate.modelId) &&
        !attempts.some(
          (attempt) =>
            attempt.providerId === candidate.providerId &&
            attempt.modelId === candidate.modelId &&
            (attempt.attemptType === "fallback" ||
              attempt.attemptType === "quality_escalation"),
        )
      );
    };
    while (attempts.length < maxTotalAttempts) {
      const model = this.dependencies.models.get(next.providerId, next.modelId);
      const adapter = this.dependencies.adapters.get(next.providerId);
      if (!model || !adapter) {
        latestFailureType = "temporary_provider_failure";
        break;
      }
      const modelKey = `${next.providerId}/${next.modelId}`;
      const modelAttemptCount = attemptsByModel.get(modelKey) ?? 0;
      if (modelAttemptCount >= plan.retryPolicy.maxAttemptsPerModel) {
        latestFailureType = "temporary_provider_failure";
        break;
      }
      if (
        !distinctModels.has(modelKey) &&
        distinctModels.size >= plan.retryPolicy.maxDistinctModels
      ) {
        limitReason = "The distinct-model limit was reached.";
        break;
      }
      const candidate = candidates.find(
        (item) => item.providerId === next.providerId && item.modelId === next.modelId,
      );
      const predictedCost = candidate?.estimatedCostUsd ?? 0;
      const costLimit = plan.retryPolicy.maxCumulativeCostUsd ?? task.maxCostUsd;
      if (cumulativeEstimatedCost + predictedCost > costLimit) {
        limitReason = "The cumulative cost limit prevented another attempt.";
        limitFailureCode = "CUMULATIVE_COST_LIMIT_REACHED";
        break;
      }
      const latencyLimit = plan.retryPolicy.maxCumulativeLatencyMs ?? task.maxLatencyMs;
      const predictedLatency = candidate?.estimatedLatencyMs ?? 0;
      if (cumulativeLatencyMs + predictedLatency > latencyLimit) {
        limitReason = "The cumulative latency limit prevented another attempt.";
        limitFailureCode = "CUMULATIVE_LATENCY_LIMIT_REACHED";
        break;
      }

      distinctModels.add(modelKey);
      attemptsByModel.set(modelKey, modelAttemptCount + 1);
      const attemptNumber = attempts.length + 1;
      const startedAt = Date.now();
      const startedAtIso = new Date(startedAt).toISOString();
      const remainingLatencyMs = Math.max(1, latencyLimit - cumulativeLatencyMs);
      const reserveFallback =
        next.type === "primary" &&
        plan.retryPolicy.allowFallbackModel &&
        fallbackQueue.length > 0;
      const fallbackReserveMs = reserveFallback
        ? Math.min(
            Math.max(
              1,
              plan.retryPolicy.minFallbackReserveMs ??
                candidates.find((item) =>
                  item.providerId === fallbackQueue[0]?.providerId &&
                  item.modelId === fallbackQueue[0]?.modelId
                )?.estimatedLatencyMs ??
                1,
            ),
            Math.max(1, remainingLatencyMs - 1),
          )
        : 0;
      const availableAttemptLatencyMs = Math.max(
        1,
        remainingLatencyMs - fallbackReserveMs,
      );
      // A repair that follows a cut-off answer gets more room and less thinking.
      const afterIncomplete = next.type === "repair" && next.retryReason === "incomplete_output";
      const request: ModelInvocationRequest = {
        model,
        systemInstructions:
          "Follow the task contract. Return only the requested output. Do not reveal private chain-of-thought.",
        taskInstructions:
          next.type === "repair"
            ? [
                "Repair the supplied output so it passes the JSON schema and deterministic module validation.",
                "Preserve valid content and use only the original task input as evidence.",
                "For evidence citations, use only identifiers, citation fields, and source URLs supplied in the original task.",
                "Return only the repaired requested output.",
              ].join(" ")
            : task.instructions,
        input:
          next.type === "repair"
            ? {
                originalInput: task.input,
                invalidOutput: next.repairSource,
                validationError: next.repairValidationMessage,
              }
            : task.input,
        outputSchema: task.outputSchema ?? task.validation.schema,
        outputFormat: task.outputFormat,
        // Reasoning models spend part of this cap on thinking, so the planned answer size alone ran out
        // ("max_output_tokens") on long structured outputs. The cap is a limit, not a charge.
        maxOutputTokens: Math.min(
          model.maxOutputTokens ?? Number.POSITIVE_INFINITY,
          Math.ceil(task.expectedOutputTokens * (afterIncomplete ? 3 : 2)),
        ),
        reasoningEffort: task.taskKind === "extraction" || afterIncomplete ? "low" : undefined,
        timeoutMs: Math.min(
          model.operationalProfile.timeoutMs,
          plan.retryPolicy.maxAttemptLatencyMs ?? Number.POSITIVE_INFINITY,
          availableAttemptLatencyMs,
        ),
        idempotencyKey: `${task.taskId}:${attemptNumber}:${next.type}`,
        aiObservability: {
          sessionId: task.workflowId,
          traceId: task.taskId,
        },
      };
      const attemptTrace = trace.startAttempt({
        attemptNumber,
        attemptType: next.type,
        retryReason: next.retryReason,
        request,
      });
      let invocation: ModelInvocationResult;
      const acquired = this.dependencies.concurrency?.tryAcquire(model) ?? true;
      if (!acquired) {
        invocation = {
          providerId: next.providerId,
          modelId: next.modelId,
          rawOutput: undefined,
          latencyMs: 0,
          status: "provider_error",
          errorCode: "CONCURRENCY_LIMIT_REACHED",
          errorMessage: "The model concurrency limit is currently reached",
        };
      } else try {
        invocation = await adapter.invoke(request);
      } catch (error) {
        invocation = syntheticProviderError(next.providerId, next.modelId, startedAt, error);
      } finally {
        if (acquired) this.dependencies.concurrency?.release(model);
      }
      // An exhausted Worker says nothing about the provider's health.
      if (!/too many subrequests/i.test(invocation.errorMessage ?? "")) {
        this.dependencies.providerHealthMonitor?.record(invocation);
      }
      const validation = validateOutput(
        invocation,
        task,
        this.dependencies.customValidators,
      );
      latestChecks = validation.checks;
      latestFailureType = validation.failureType;
      latestValidationMessage = validation.checks
        .findLast((check) => !check.passed && check.message)
        ?.message;
      lastOutput = validation.output ?? invocation.rawOutput;
      if (validation.failureType === "authentication_failure") deadProviders.add(next.providerId);
      const measuredCost = actualEstimatedCost(invocation, model);
      const estimatedCost = measuredCost ?? candidate?.estimatedCostUsd ?? 0;
      attemptTrace.end({ invocation, estimatedCostUsd: measuredCost, validation });
      cumulativeEstimatedCost += estimatedCost;
      cumulativeReportedCost += invocation.providerReportedCostUsd ?? 0;
      cumulativeLatencyMs += invocation.latencyMs;
      inputTokens += invocation.inputTokens ?? 0;
      cachedInputTokens += invocation.cachedInputTokens ?? 0;
      outputTokens += invocation.outputTokens ?? 0;

      const summary: TaskAttemptSummary = {
        attemptNumber,
        attemptType: next.type,
        providerId: next.providerId,
        modelId: next.modelId,
        status: invocation.status,
        validationPassed: validation.passed,
        estimatedCostUsd: estimatedCost,
        providerReportedCostUsd: invocation.providerReportedCostUsd,
        inputTokens: invocation.inputTokens,
        cachedInputTokens: invocation.cachedInputTokens,
        outputTokens: invocation.outputTokens,
        latencyMs: invocation.latencyMs,
        failureCategory: validation.passed ? undefined : failureCode(validation.failureType),
        retryReason: next.retryReason,
        providerErrorCode: safeProviderCode(invocation.errorCode),
        safeErrorMessage: safeProviderMessage(invocation.errorMessage),
        providerRequestId: safeProviderRequestId(invocation.providerRequestId),
        responseCategory: validation.responseCategory,
        validationCategory: validation.validationCategory,
      };
      attempts.push(summary);
      const completedAt = new Date().toISOString();
      await this.dependencies.repository.recordAttempt({
        taskId: task.taskId,
        summary,
        candidateScore: candidate,
        routingReason: plan.routingReasonCode,
        validationChecks: validation.checks,
        startedAt: startedAtIso,
        completedAt,
      });
      const telemetryResult = await this.dependencies.telemetry.reportAttempt({
        task,
        attempt: summary,
        invocation,
        policyVersion: this.dependencies.policy.version,
        routingReasonCode: plan.routingReasonCode,
        retryReason: next.retryReason,
        fallbackReason:
          next.type === "fallback" || next.type === "quality_escalation"
            ? next.retryReason
            : undefined,
        completedAt,
      });
      if (!telemetryResult.ok) {
        console.warn(
          JSON.stringify({
            component: "ai_reasoning_router",
            taskId: task.taskId,
            attemptNumber,
            errorCode: "TELEMETRY_WRITE_FAILED",
          }),
        );
      }

      if (validation.passed) {
        const warnings = validation.checks
          .filter((check) => check.severity === "warning")
          .flatMap((check) => (check.message ? [check.message] : []));
        if (cumulativeEstimatedCost > costLimit) {
          warnings.push("The provider-reported usage exceeded the planned cumulative cost.");
        }
        if (cumulativeLatencyMs > latencyLimit) {
          warnings.push("The completed attempt exceeded the planned cumulative latency.");
        }
        const result = buildResult({
          task,
          plan,
          policyVersion: this.dependencies.policy.version,
          attempts,
          status: warnings.length ? "completed_with_warnings" : "completed",
          validation: { passed: true, checks: validation.checks },
          feedbackToken,
          output: validation.output,
          warnings,
          selectedProviderId: next.providerId,
          selectedModelId: next.modelId,
          estimatedCostUsd: cumulativeEstimatedCost,
          providerReportedCostUsd: cumulativeReportedCost,
          latencyMs: cumulativeLatencyMs,
          inputTokens,
          cachedInputTokens,
          outputTokens,
        });
        return result;
      }

      if (cumulativeEstimatedCost >= costLimit) {
        limitReason = "The cumulative cost limit prevented another attempt.";
        limitFailureCode = "CUMULATIVE_COST_LIMIT_REACHED";
        break;
      }
      if (cumulativeLatencyMs >= latencyLimit) {
        limitReason =
          fallbackQueue.length && attempts.length < maxTotalAttempts
            ? "The primary attempt consumed the cumulative latency budget before the planned fallback could start."
            : "The cumulative latency limit prevented another attempt.";
        limitFailureCode = "CUMULATIVE_LATENCY_LIMIT_REACHED";
        break;
      }
      if (
        !validation.failureType ||
        !plan.retryPolicy.retryableFailureTypes.includes(validation.failureType)
      ) {
        break;
      }

      const isTransient =
        validation.failureType === "timeout" ||
        validation.failureType === "rate_limit" ||
        validation.failureType === "temporary_provider_failure";
      const canRetrySame =
        isTransient &&
        plan.retryPolicy.allowSameModelRetry &&
        (attemptsByModel.get(modelKey) ?? 0) < plan.retryPolicy.maxAttemptsPerModel;
      if (
        validation.failureType === "timeout" &&
        plan.retryPolicy.preferFallbackOnTimeout &&
        plan.retryPolicy.allowFallbackModel
      ) {
        const fallback = takeFallbackCandidate();
        if (fallback) {
          next = {
            ...fallback,
            type: "fallback",
            retryReason: validation.failureType,
          };
          continue;
        }
      }
      if (canRetrySame) {
        next = {
          providerId: next.providerId,
          modelId: next.modelId,
          type: "same_model_retry",
          retryReason: validation.failureType,
        };
        continue;
      }

      const isRepairable =
        validation.failureType === "invalid_json" ||
        validation.failureType === "schema_validation" ||
        validation.failureType === "module_validation" ||
        (
          validation.failureType === "incomplete_output" &&
          invocation.errorCode === "PROVIDER_RESPONSE_INCOMPLETE"
        );
      const hasUsableRepairSource =
        (typeof lastOutput === "string" && lastOutput.trim().length > 2) ||
        (typeof lastOutput === "object" && lastOutput !== null);
      if (
        isRepairable &&
        hasUsableRepairSource &&
        plan.retryPolicy.allowRepairAttempt &&
        !repairUsed &&
        attempts.length < maxTotalAttempts
      ) {
        const repairCandidate =
          (attemptsByModel.get(modelKey) ?? 0) <
          plan.retryPolicy.maxAttemptsPerModel
            ? { providerId: next.providerId, modelId: next.modelId }
            : takeFallbackCandidate();
        if (repairCandidate) {
          repairUsed = true;
          next = {
            ...repairCandidate,
            type: "repair",
            retryReason: validation.failureType,
            repairSource: lastOutput,
            repairValidationMessage: latestValidationMessage,
          };
          continue;
        }
      }

      if (plan.retryPolicy.allowFallbackModel) {
        const fallback = takeFallbackCandidate();
        if (fallback) {
          const fallbackModel = this.dependencies.models.get(
            fallback.providerId,
            fallback.modelId,
          );
          const qualityEscalation =
            plan.retryPolicy.allowQualityEscalation &&
            !!fallbackModel &&
            fallbackModel.baselineScores.reasoning >
              model.baselineScores.reasoning + 0.05;
          next = {
            ...fallback,
            type: qualityEscalation ? "quality_escalation" : "fallback",
            retryReason: validation.failureType,
          };
          continue;
        }
      }
      break;
    }

    // When the attempts ran out on a provider-side fault, name that fault: "maximum attempts" alone hides
    // whether the provider was down, over its quota or too slow, and sends people to the wrong fix.
    const providerSideFault = latestFailureType !== undefined && PROVIDER_SIDE_FAILURES.has(latestFailureType);
    // A rejected request is only fixable if the person can see what the provider objected to.
    const rejectedBecause = latestFailureType === "request_rejected" ? attempts.at(-1)?.safeErrorMessage : undefined;
    const failureReason = rejectedBecause
      ? `${publicFailureReason(latestFailureType)} ${attempts.at(-1)!.providerId} (${attempts.at(-1)!.modelId}) said: "${rejectedBecause}"`
      : publicFailureReason(latestFailureType);
    const unresolvedReason =
      limitReason ??
      (attempts.length >= maxTotalAttempts
        ? providerSideFault
          ? `${failureReason} The maximum total attempt count was reached.`
          : "The maximum total attempt count was reached."
        : failureReason);
    const result = buildResult({
      task,
      plan,
      policyVersion: this.dependencies.policy.version,
      attempts,
      status: "unresolved",
      validation: { passed: false, checks: latestChecks },
      feedbackToken,
      unresolvedReason,
      failureCode:
        limitFailureCode ??
        (attempts.length >= maxTotalAttempts && !providerSideFault
          ? "RETRY_LIMIT_REACHED"
          : (failureCode(latestFailureType) as FailureCode)),
      selectedProviderId: attempts.at(-1)?.providerId,
      selectedModelId: attempts.at(-1)?.modelId,
      estimatedCostUsd: cumulativeEstimatedCost,
      providerReportedCostUsd: cumulativeReportedCost,
      latencyMs: cumulativeLatencyMs,
      inputTokens,
      cachedInputTokens,
      outputTokens,
    });
    return result;
  }
}
