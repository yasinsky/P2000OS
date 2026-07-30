import { createCostLabClient } from "../../client/cost-lab";
import type { ModelInvocationResult } from "../ai-providers/adapter";
import type {
  AiTaskResult,
  AttemptType,
  NormalizedAiTaskRequest,
  TaskAttemptSummary,
} from "../ai-routing/contracts";

export interface AttemptTelemetryInput {
  task: NormalizedAiTaskRequest;
  attempt: TaskAttemptSummary;
  invocation: ModelInvocationResult;
  policyVersion: string;
  routingReasonCode: string;
  retryReason?: string;
  fallbackReason?: string;
  taskOutcome?: AiTaskResult["status"];
  completedAt: string;
}

export interface AiRoutingTelemetry {
  reportAttempt(input: AttemptTelemetryInput): Promise<{ ok: boolean; error?: string }>;
}

export class NoopRoutingTelemetry implements AiRoutingTelemetry {
  async reportAttempt() {
    return { ok: true };
  }
}

export function createCostLabRoutingTelemetry(options: {
  endpoint: string;
  apiKey: string;
  timeoutMs?: number;
  retries?: number;
}): AiRoutingTelemetry {
  const client = createCostLabClient(options);
  return {
    async reportAttempt(input) {
      try {
        const result = await client.trackUsage({
          externalEventId: `${input.task.taskId}:${input.attempt.attemptNumber}:${input.attempt.attemptType}`,
          timestamp: input.completedAt,
          project: input.task.projectId,
          module: input.task.moduleId,
          workflow: input.task.workflowId,
          task: input.task.taskKind,
          provider: input.invocation.providerId,
          model: input.invocation.modelId,
          usage: {
            input_tokens: input.invocation.inputTokens,
            cached_input_tokens: input.invocation.cachedInputTokens,
            output_tokens: input.invocation.outputTokens,
            reasoning_tokens: input.invocation.reasoningTokens,
          },
          status:
            input.invocation.status === "success"
              ? input.attempt.validationPassed
                ? "success"
                : "partial"
              : "failed",
          latencyMs: input.invocation.latencyMs,
          requestId: input.invocation.providerRequestId,
          traceId: input.task.taskId,
          retryCount: Math.max(0, input.attempt.attemptNumber - 1),
          metadata: {
            task_id: input.task.taskId,
            module_id: input.task.moduleId,
            workflow_id: input.task.workflowId,
            task_kind: input.task.taskKind,
            quality_tier: input.task.qualityTier,
            attempt_number: input.attempt.attemptNumber,
            attempt_type: input.attempt.attemptType,
            routing_policy_version: input.policyVersion,
            routing_reason_code: input.routingReasonCode,
            validation_outcome: input.attempt.validationPassed ? "passed" : "failed",
            provider_error_code: input.attempt.providerErrorCode ?? null,
            response_category: input.attempt.responseCategory ?? null,
            validation_category: input.attempt.validationCategory ?? null,
            task_outcome: input.taskOutcome ?? null,
            retry_reason: input.retryReason ?? null,
            fallback_reason: input.fallbackReason ?? null,
            provider_reported_cost_usd:
              input.invocation.providerReportedCostUsd ?? null,
          },
        });
        return { ok: result.ok, error: result.error };
      } catch (error) {
        console.warn(
          JSON.stringify({
            component: "ai_reasoning_router",
            operation: "cost_lab_telemetry",
            taskId: input.task.taskId,
            attemptNumber: input.attempt.attemptNumber,
            status: "failed",
            errorCode: "TELEMETRY_WRITE_FAILED",
            message: error instanceof Error ? error.message : "Unknown telemetry error",
          }),
        );
        return {
          ok: false,
          error: error instanceof Error ? error.message : "Unknown telemetry error",
        };
      }
    },
  };
}

export const attemptTypes: AttemptType[] = [
  "primary",
  "same_model_retry",
  "fallback",
  "quality_escalation",
  "repair",
  "semantic_validation",
];
