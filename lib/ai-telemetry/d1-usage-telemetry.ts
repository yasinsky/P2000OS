import { D1UsageRepository } from "../d1-usage-repository";
import {
  ingestUsageEvent,
  type UsageRepository,
} from "../ingestion-service";
import type { UsageEventPayload } from "../usage-schema";
import type {
  AiRoutingTelemetry,
  AttemptTelemetryInput,
} from "./cost-lab-adapter";

export interface UsageEventTelemetry {
  reportUsageEvent(
    payload: UsageEventPayload,
  ): Promise<{ ok: boolean; eventId?: string; error?: string }>;
}

function warning(
  operation: string,
  identifiers: Record<string, string | number | undefined>,
  error: unknown,
) {
  console.warn(
    JSON.stringify({
      component: "cost_lab_telemetry",
      operation,
      ...identifiers,
      status: "failed",
      errorCode: "TELEMETRY_WRITE_FAILED",
      message: error instanceof Error ? error.message : "Unknown telemetry error",
    }),
  );
}

export class RepositoryUsageEventTelemetry implements UsageEventTelemetry {
  constructor(private readonly repository: UsageRepository) {}

  async reportUsageEvent(payload: UsageEventPayload) {
    try {
      const result = await ingestUsageEvent(payload, this.repository);
      return { ok: true, eventId: result.id };
    } catch (error) {
      warning(
        "direct_usage_ingestion",
        {
          traceId: payload.trace_id,
          externalEventId: payload.external_event_id,
        },
        error,
      );
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Unknown telemetry error",
      };
    }
  }
}

export class D1UsageEventTelemetry extends RepositoryUsageEventTelemetry {
  constructor(db: D1Database) {
    super(new D1UsageRepository(db));
  }
}

export class RepositoryRoutingTelemetry implements AiRoutingTelemetry {
  constructor(private readonly repository: UsageRepository) {}

  async reportAttempt(input: AttemptTelemetryInput) {
    const payload: UsageEventPayload = {
      external_event_id: `${input.task.taskId}:${input.attempt.attemptNumber}:${input.attempt.attemptType}`,
      timestamp: input.completedAt,
      project: input.task.projectId,
      module: input.task.moduleId,
      workflow: input.task.workflowId,
      task: input.task.taskKind,
      provider: input.invocation.providerId,
      model: input.invocation.modelId,
      environment:
        process.env.NODE_ENV === "production" ? "production" : "development",
      usage: {
        input_tokens: input.invocation.inputTokens ?? 0,
        cached_input_tokens: input.invocation.cachedInputTokens ?? 0,
        output_tokens: input.invocation.outputTokens ?? 0,
        reasoning_tokens: input.invocation.reasoningTokens ?? 0,
        image_units: 0,
        audio_units: 0,
        tool_calls: 0,
        page_count: 0,
        search_count: 0,
        credit_count: 0,
        browser_minutes: 0,
      },
      status:
        input.invocation.status === "success"
          ? input.attempt.validationPassed
            ? "success"
            : "partial"
          : "failed",
      latency_ms: input.invocation.latencyMs,
      request_id: input.invocation.providerRequestId,
      trace_id: input.task.taskId,
      retry_count: Math.max(0, input.attempt.attemptNumber - 1),
      metadata: {
        task_id: input.task.taskId,
        company_id: typeof input.task.metadata?.company_id === "string" ? input.task.metadata.company_id : null,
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
      raw_usage: {},
    };
    try {
      const result = await ingestUsageEvent(payload, this.repository, {
        trustedEstimatedCostUsdMicros:
          input.attempt.estimatedCostUsd == null
            ? undefined
            : Math.round(input.attempt.estimatedCostUsd * 1_000_000),
      });
      return { ok: true, eventId: result.id };
    } catch (error) {
      warning(
        "router_attempt_ingestion",
        {
          taskId: input.task.taskId,
          attemptNumber: input.attempt.attemptNumber,
        },
        error,
      );
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Unknown telemetry error",
      };
    }
  }
}

export class D1RoutingTelemetry extends RepositoryRoutingTelemetry {
  constructor(db: D1Database) {
    super(new D1UsageRepository(db));
  }
}
