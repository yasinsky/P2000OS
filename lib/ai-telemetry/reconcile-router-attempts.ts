import { D1UsageRepository } from "../d1-usage-repository";
import { ingestUsageEvent } from "../ingestion-service";
import type { UsageEventPayload } from "../usage-schema";

type RouterAttemptRow = {
  attemptId: string;
  taskId: string;
  attemptNumber: number;
  attemptType: string;
  providerId: string;
  modelId: string;
  routingReason: string;
  completedAt: string;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsdMicros: number | null;
  reportedCostUsdMicros: number | null;
  latencyMs: number;
  providerResultStatus: string;
  validationPassed: number | boolean;
  failureCategory: string | null;
  retryReason: string | null;
  providerErrorCode: string | null;
  safeErrorMessage: string | null;
  providerRequestId: string | null;
  responseCategory: string | null;
  validationCategory: string | null;
  projectId: string;
  moduleId: string;
  workflowId: string;
  taskKind: string;
  qualityTier: string;
  policyVersion: string;
};

export type RouterReconciliationResult = {
  attemptsFound: number;
  eventsInserted: number;
  duplicates: number;
  unresolvedEvents: number;
  remainingUnmappedAttempts: number;
  errors: Array<{ attemptId: string; reason: string }>;
};

export function routerAttemptExternalEventId(
  attempt: Pick<RouterAttemptRow, "taskId" | "attemptNumber" | "attemptType">,
) {
  return `${attempt.taskId}:${attempt.attemptNumber}:${attempt.attemptType}`;
}

export function routerAttemptToUsagePayload(
  attempt: RouterAttemptRow,
  environment: UsageEventPayload["environment"],
): UsageEventPayload {
  const validationPassed =
    attempt.validationPassed === true || Number(attempt.validationPassed) === 1;
  return {
    external_event_id: routerAttemptExternalEventId(attempt),
    timestamp: attempt.completedAt,
    project: attempt.projectId,
    module: attempt.moduleId,
    workflow: attempt.workflowId,
    task: attempt.taskKind,
    provider: attempt.providerId,
    model: attempt.modelId,
    environment,
    usage: {
      input_tokens: attempt.inputTokens ?? 0,
      cached_input_tokens: attempt.cachedInputTokens ?? 0,
      output_tokens: attempt.outputTokens ?? 0,
      reasoning_tokens: 0,
      image_units: 0,
      audio_units: 0,
      tool_calls: 0,
      page_count: 0,
      search_count: 0,
      credit_count: 0,
      browser_minutes: 0,
    },
    latency_ms: attempt.latencyMs,
    retry_count: Math.max(0, attempt.attemptNumber - 1),
    status:
      attempt.providerResultStatus === "success"
        ? validationPassed
          ? "success"
          : "partial"
        : "failed",
    request_id: attempt.providerRequestId ?? undefined,
    trace_id: attempt.taskId,
    prompt_version: attempt.policyVersion,
    metadata: {
      task_id: attempt.taskId,
      module_id: attempt.moduleId,
      workflow_id: attempt.workflowId,
      task_kind: attempt.taskKind,
      quality_tier: attempt.qualityTier,
      attempt_number: attempt.attemptNumber,
      attempt_type: attempt.attemptType,
      routing_policy_version: attempt.policyVersion,
      routing_reason_code: attempt.routingReason,
      validation_outcome: validationPassed ? "passed" : "failed",
      provider_error_code: attempt.providerErrorCode,
      response_category: attempt.responseCategory,
      validation_category: attempt.validationCategory,
      failure_category: attempt.failureCategory,
      retry_reason: attempt.retryReason,
      provider_reported_cost_usd:
        attempt.reportedCostUsdMicros == null
          ? null
          : attempt.reportedCostUsdMicros / 1_000_000,
      reconciled_from: "ai_task_attempts",
    },
    raw_usage: {},
  };
}

async function recordMappingIssue(
  db: D1Database,
  attempt: RouterAttemptRow,
  reason: string,
) {
  const existing = await db
    .prepare(
      `SELECT id FROM issues
       WHERE type = 'telemetry mapping'
         AND json_extract(technical_details_json, '$.attempt_id') = ?
       LIMIT 1`,
    )
    .bind(attempt.attemptId)
    .first();
  if (existing) return;
  const [project, provider] = await Promise.all([
    db
      .prepare("SELECT id FROM projects WHERE slug = ? LIMIT 1")
      .bind(attempt.projectId)
      .first<{ id: string }>(),
    db
      .prepare("SELECT id FROM providers WHERE slug = ? LIMIT 1")
      .bind(attempt.providerId)
      .first<{ id: string }>(),
  ]);
  await db
    .prepare(
      `INSERT INTO issues (
        id, severity, type, title, description, project_id, provider_id,
        usage_event_id, workflow, suggested_action, technical_details_json,
        status, detected_at
      ) VALUES (?, 'critical', 'telemetry mapping', ?, ?, ?, ?, NULL, ?, ?, ?,
        'open', ?)`,
    )
    .bind(
      crypto.randomUUID(),
      "Router attempt could not be normalized",
      "A durable router attempt remains outside the Cost Lab ledger.",
      project?.id ?? null,
      provider?.id ?? null,
      attempt.workflowId,
      "Repair the missing reference data, then rerun protected reconciliation.",
      JSON.stringify({
        source: "router_attempt_reconciliation",
        attempt_id: attempt.attemptId,
        task_id: attempt.taskId,
        project_slug: attempt.projectId,
        provider_slug: attempt.providerId,
        model_name: attempt.modelId,
        reason,
      }),
      new Date().toISOString(),
    )
    .run();
}

async function countRemaining(db: D1Database) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM ai_task_attempts a
       WHERE NOT EXISTS (
         SELECT 1 FROM usage_events u
         WHERE u.external_event_id =
           a.task_id || ':' || a.attempt_number || ':' || a.attempt_type
       )`,
    )
    .first<{ count: number }>();
  return Number(row?.count ?? 0);
}

export async function reconcileRouterAttempts(
  db: D1Database,
  options: {
    environment?: UsageEventPayload["environment"];
  } = {},
): Promise<RouterReconciliationResult> {
  const rows = await db
    .prepare(
      `SELECT a.id AS attemptId, a.task_id AS taskId,
        a.attempt_number AS attemptNumber, a.attempt_type AS attemptType,
        a.provider_id AS providerId, a.model_id AS modelId,
        a.routing_reason AS routingReason, a.completed_at AS completedAt,
        a.input_tokens AS inputTokens,
        a.cached_input_tokens AS cachedInputTokens,
        a.output_tokens AS outputTokens,
        a.estimated_cost_usd_micros AS estimatedCostUsdMicros,
        a.reported_cost_usd_micros AS reportedCostUsdMicros,
        a.latency_ms AS latencyMs,
        a.provider_result_status AS providerResultStatus,
        a.validation_passed AS validationPassed,
        a.failure_category AS failureCategory,
        a.retry_reason AS retryReason,
        a.provider_error_code AS providerErrorCode,
        a.safe_error_message AS safeErrorMessage,
        a.provider_request_id AS providerRequestId,
        a.response_category AS responseCategory,
        a.validation_category AS validationCategory,
        r.project_id AS projectId, r.module_id AS moduleId,
        r.workflow_id AS workflowId, r.task_kind AS taskKind,
        r.quality_tier AS qualityTier, r.policy_version AS policyVersion
      FROM ai_task_attempts a
      JOIN ai_task_runs r ON r.task_id = a.task_id
      WHERE NOT EXISTS (
        SELECT 1 FROM usage_events u
        WHERE u.external_event_id =
          a.task_id || ':' || a.attempt_number || ':' || a.attempt_type
      )
      ORDER BY a.completed_at, a.task_id, a.attempt_number`,
    )
    .all<RouterAttemptRow>();
  const repository = new D1UsageRepository(db);
  const result: RouterReconciliationResult = {
    attemptsFound: rows.results.length,
    eventsInserted: 0,
    duplicates: 0,
    unresolvedEvents: 0,
    remainingUnmappedAttempts: 0,
    errors: [],
  };
  for (const attempt of rows.results) {
    try {
      const ingested = await ingestUsageEvent(
        routerAttemptToUsagePayload(
          attempt,
          options.environment ??
            (process.env.NODE_ENV === "production"
              ? "production"
              : "development"),
        ),
        repository,
        {
          trustedEstimatedCostUsdMicros:
            attempt.estimatedCostUsdMicros ?? undefined,
        },
      );
      if (ingested.duplicate) result.duplicates += 1;
      else result.eventsInserted += 1;
      if (ingested.calculationStatus === "unresolved") {
        result.unresolvedEvents += 1;
      }
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Unknown reconciliation error";
      result.errors.push({ attemptId: attempt.attemptId, reason });
      await recordMappingIssue(db, attempt, reason);
    }
  }
  result.remainingUnmappedAttempts = await countRemaining(db);
  return result;
}
