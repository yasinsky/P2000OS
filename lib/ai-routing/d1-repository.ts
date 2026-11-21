import type {
  AiTaskFeedback,
  AiTaskResult,
  AttemptType,
  CandidateScore,
  ExecutionPlan,
  ModelProfile,
  NormalizedAiTaskRequest,
  PerformanceEvidence,
  QualityTier,
  RoutingDecisionRecord,
  TaskAttemptSummary,
  TaskKind,
} from "./contracts";
import {
  type RecordAttemptInput,
  type RoutingRepository,
  safeConstraints,
  type StartRunInput,
} from "./repository";

const toMicros = (value?: number) =>
  value == null ? null : Math.round(value * 1_000_000);
const fromMicros = (value: unknown) =>
  value == null ? undefined : Number(value) / 1_000_000;

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** Evidence window and cache lifetime; routing reads this on every AI task. */
const EVIDENCE_WINDOW_DAYS = 14;
const EVIDENCE_CACHE_TTL_MS = 60_000;

export class D1RoutingRepository implements RoutingRepository {
  constructor(private readonly db: D1Database) {}

  async startRun(input: StartRunInput) {
    const selected = input.plan?.selectedCandidate;
    await this.db
      .prepare(
        `INSERT INTO ai_task_runs (
          task_id, project_id, module_id, framework_id, workflow_id, task_kind, output_format,
          quality_tier, policy_version, normalized_constraints_json, candidates_json,
          execution_plan_json, selected_provider_id, selected_model_id, feedback_token_hash,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.task.taskId,
        input.task.projectId,
        input.task.moduleId,
        input.task.frameworkId ?? null,
        input.task.workflowId,
        input.task.taskKind,
        input.task.outputFormat,
        input.task.qualityTier,
        input.policyVersion,
        JSON.stringify(safeConstraints(input.task)),
        JSON.stringify(input.candidates),
        input.plan ? JSON.stringify(input.plan) : null,
        selected?.providerId ?? null,
        selected?.modelId ?? null,
        input.feedbackTokenHash,
        new Date().toISOString(),
      )
      .run();
  }

  async recordAttempt(input: RecordAttemptInput) {
    const attempt = input.summary;
    await this.db
      .prepare(
        `INSERT INTO ai_task_attempts (
          id, task_id, attempt_number, attempt_type, provider_id, model_id,
          candidate_score_json, routing_reason, started_at, completed_at, input_tokens,
          cached_input_tokens, output_tokens, estimated_cost_usd_micros,
          reported_cost_usd_micros, latency_ms, provider_result_status,
          validation_passed, validation_json, failure_category, retry_reason,
          provider_error_code, safe_error_message, provider_request_id,
          response_category, validation_category
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        input.taskId,
        attempt.attemptNumber,
        attempt.attemptType,
        attempt.providerId,
        attempt.modelId,
        input.candidateScore ? JSON.stringify(input.candidateScore) : null,
        input.routingReason,
        input.startedAt,
        input.completedAt,
        attempt.inputTokens ?? null,
        attempt.cachedInputTokens ?? null,
        attempt.outputTokens ?? null,
        toMicros(attempt.estimatedCostUsd),
        toMicros(attempt.providerReportedCostUsd),
        attempt.latencyMs,
        attempt.status,
        attempt.validationPassed ? 1 : 0,
        JSON.stringify(input.validationChecks),
        attempt.failureCategory ?? null,
        attempt.retryReason ?? null,
        attempt.providerErrorCode ?? null,
        attempt.safeErrorMessage ?? null,
        attempt.providerRequestId ?? null,
        attempt.responseCategory ?? null,
        attempt.validationCategory ?? null,
      )
      .run();
  }

  async completeRun(taskId: string, result: AiTaskResult) {
    await this.db
      .prepare(
        `UPDATE ai_task_runs SET
          selected_provider_id = COALESCE(?, selected_provider_id),
          selected_model_id = COALESCE(?, selected_model_id),
          final_status = ?,
          final_failure_code = ?,
          total_estimated_cost_usd_micros = ?,
          total_reported_cost_usd_micros = ?,
          total_latency_ms = ?,
          completed_at = ?
        WHERE task_id = ?`,
      )
      .bind(
        result.selectedProviderId ?? null,
        result.selectedModelId ?? null,
        result.status,
        result.failureCode ?? null,
        toMicros(result.usage.estimatedCostUsd),
        toMicros(result.usage.providerReportedCostUsd),
        result.usage.latencyMs,
        new Date().toISOString(),
        taskId,
      )
      .run();
  }

  async verifyFeedbackToken(taskId: string, moduleId: string, feedbackTokenHash: string) {
    const row = await this.db
      .prepare(
        `SELECT task_id FROM ai_task_runs
         WHERE task_id = ? AND module_id = ? AND feedback_token_hash = ? LIMIT 1`,
      )
      .bind(taskId, moduleId, feedbackTokenHash)
      .first();
    return !!row;
  }

  async saveFeedback(feedback: AiTaskFeedback) {
    await this.db
      .prepare(
        `INSERT INTO ai_task_feedback (
          id, task_id, module_id, outcome, scores_json, reason_codes_json, comments,
          edited_output_provided, edit_distance_estimate, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id) DO UPDATE SET
          module_id = excluded.module_id,
          outcome = excluded.outcome,
          scores_json = excluded.scores_json,
          reason_codes_json = excluded.reason_codes_json,
          comments = excluded.comments,
          edited_output_provided = excluded.edited_output_provided,
          edit_distance_estimate = excluded.edit_distance_estimate,
          metadata_json = excluded.metadata_json,
          created_at = excluded.created_at`,
      )
      .bind(
        crypto.randomUUID(),
        feedback.taskId,
        feedback.moduleId,
        feedback.outcome,
        JSON.stringify(feedback.scores ?? {}),
        JSON.stringify(feedback.reasonCodes ?? []),
        feedback.comments ?? null,
        feedback.editedOutputProvided == null ? null : feedback.editedOutputProvided ? 1 : 0,
        feedback.editDistanceEstimate ?? null,
        JSON.stringify(feedback.metadata ?? {}),
        new Date().toISOString(),
      )
      .run();
  }

  async explainRouting(taskId: string): Promise<RoutingDecisionRecord | null> {
    const run = await this.db
      .prepare("SELECT * FROM ai_task_runs WHERE task_id = ? LIMIT 1")
      .bind(taskId)
      .first<Record<string, unknown>>();
    if (!run) return null;
    const attemptsResult = await this.db
      .prepare(
        `SELECT attempt_number AS attemptNumber, attempt_type AS attemptType,
          provider_id AS providerId, model_id AS modelId,
          provider_result_status AS status, validation_passed AS validationPassed,
          estimated_cost_usd_micros AS estimatedCostUsdMicros,
          reported_cost_usd_micros AS providerReportedCostUsdMicros,
          input_tokens AS inputTokens, cached_input_tokens AS cachedInputTokens,
          output_tokens AS outputTokens, latency_ms AS latencyMs,
          failure_category AS failureCategory, retry_reason AS retryReason,
          provider_error_code AS providerErrorCode,
          safe_error_message AS safeErrorMessage,
          provider_request_id AS providerRequestId,
          response_category AS responseCategory,
          validation_category AS validationCategory
        FROM ai_task_attempts WHERE task_id = ? ORDER BY attempt_number`,
      )
      .bind(taskId)
      .all<Record<string, unknown>>();
    const feedbackRow = await this.db
      .prepare("SELECT * FROM ai_task_feedback WHERE task_id = ? LIMIT 1")
      .bind(taskId)
      .first<Record<string, unknown>>();
    const attempts: TaskAttemptSummary[] = attemptsResult.results.map((row) => ({
      attemptNumber: Number(row.attemptNumber),
      attemptType: row.attemptType as AttemptType,
      providerId: String(row.providerId),
      modelId: String(row.modelId),
      status: row.status as TaskAttemptSummary["status"],
      validationPassed: Boolean(row.validationPassed),
      estimatedCostUsd: fromMicros(row.estimatedCostUsdMicros),
      providerReportedCostUsd: fromMicros(row.providerReportedCostUsdMicros),
      inputTokens: row.inputTokens == null ? undefined : Number(row.inputTokens),
      cachedInputTokens: row.cachedInputTokens == null ? undefined : Number(row.cachedInputTokens),
      outputTokens: row.outputTokens == null ? undefined : Number(row.outputTokens),
      latencyMs: Number(row.latencyMs),
      failureCategory: row.failureCategory ? String(row.failureCategory) : undefined,
      retryReason: row.retryReason ? String(row.retryReason) : undefined,
      providerErrorCode: row.providerErrorCode ? String(row.providerErrorCode) : undefined,
      safeErrorMessage: row.safeErrorMessage ? String(row.safeErrorMessage) : undefined,
      providerRequestId: row.providerRequestId ? String(row.providerRequestId) : undefined,
      responseCategory: row.responseCategory ? String(row.responseCategory) : undefined,
      validationCategory: row.validationCategory ? String(row.validationCategory) : undefined,
    }));
    const feedback = feedbackRow
      ? {
          taskId,
          moduleId: String(feedbackRow.module_id),
          outcome: String(feedbackRow.outcome) as AiTaskFeedback["outcome"],
          scores: parseJson(feedbackRow.scores_json, {}),
          reasonCodes: parseJson(feedbackRow.reason_codes_json, []),
          editedOutputProvided:
            feedbackRow.edited_output_provided == null
              ? undefined
              : Boolean(feedbackRow.edited_output_provided),
          editDistanceEstimate:
            feedbackRow.edit_distance_estimate == null
              ? undefined
              : Number(feedbackRow.edit_distance_estimate),
          comments: feedbackRow.comments ? String(feedbackRow.comments) : undefined,
          metadata: parseJson(feedbackRow.metadata_json, {}),
        }
      : undefined;
    return {
      taskId,
      moduleId: String(run.module_id),
      frameworkId: run.framework_id ? String(run.framework_id) : undefined,
      taskKind: run.task_kind as TaskKind,
      qualityTier: run.quality_tier as QualityTier,
      policyVersion: String(run.policy_version),
      normalizedConstraints: parseJson(run.normalized_constraints_json, {}),
      candidates: parseJson<CandidateScore[]>(run.candidates_json, []),
      plan: run.execution_plan_json
        ? parseJson<ExecutionPlan | undefined>(run.execution_plan_json, undefined)
        : undefined,
      attempts,
      finalStatus: run.final_status
        ? (String(run.final_status) as AiTaskResult["status"])
        : undefined,
      finalFailureCode: run.final_failure_code
        ? (String(run.final_failure_code) as RoutingDecisionRecord["finalFailureCode"])
        : undefined,
      totalEstimatedCostUsd: fromMicros(run.total_estimated_cost_usd_micros),
      totalReportedCostUsd: fromMicros(run.total_reported_cost_usd_micros),
      totalLatencyMs:
        run.total_latency_ms == null ? undefined : Number(run.total_latency_ms),
      feedback,
      createdAt: String(run.created_at),
      completedAt: run.completed_at ? String(run.completed_at) : undefined,
    };
  }

  private readonly evidenceCache = new Map<
    string,
    { expiresAt: number; value: Promise<Map<string, PerformanceEvidence>> }
  >();

  async getPerformanceEvidence(
    task: NormalizedAiTaskRequest,
    model: ModelProfile,
  ): Promise<PerformanceEvidence | null> {
    const all = await this.evidenceForTask(task);
    return all.get(`${model.providerId}/${model.modelId}`) ?? null;
  }

  /**
   * Evidence for every model of one (module, task kind, format, tier) in a single grouped
   * query over a bounded window, cached briefly. Replaces one 500-row join per model per task.
   * Success, acceptance and quality are credited only to the attempt whose output passed
   * validation, so a fallback's success is not credited to the primary that failed.
   */
  private evidenceForTask(task: NormalizedAiTaskRequest) {
    const key = [task.moduleId, task.taskKind, task.outputFormat, task.qualityTier].join("|");
    const nowMs = Date.now();
    const cached = this.evidenceCache.get(key);
    if (cached && cached.expiresAt > nowMs) return cached.value;
    const value = this.queryEvidence(task, new Date(nowMs - EVIDENCE_WINDOW_DAYS * 86_400_000));
    this.evidenceCache.set(key, { expiresAt: nowMs + EVIDENCE_CACHE_TTL_MS, value });
    value.catch(() => this.evidenceCache.delete(key));
    return value;
  }

  private async queryEvidence(task: NormalizedAiTaskRequest, since: Date) {
    const filter = `r.module_id = ? AND r.task_kind = ? AND r.output_format = ?
          AND r.quality_tier = ? AND r.created_at >= ?`;
    const binds = [
      task.moduleId,
      task.taskKind,
      task.outputFormat,
      task.qualityTier,
      since.toISOString(),
    ];
    const [aggregates, scores] = await Promise.all([
      this.db
        .prepare(
          `SELECT a.provider_id AS providerId, a.model_id AS modelId,
            COUNT(DISTINCT r.task_id) AS sampleCount,
            COUNT(DISTINCT CASE WHEN a.validation_passed
              AND r.final_status IN ('completed','completed_with_warnings')
              THEN r.task_id END) AS successCount,
            SUM(CASE WHEN a.validation_passed THEN 1 ELSE 0 END) AS schemaPassCount,
            COUNT(DISTINCT CASE WHEN a.validation_passed AND f.outcome = 'accepted' THEN r.task_id END) AS acceptedCount,
            COUNT(DISTINCT CASE WHEN a.validation_passed AND f.outcome = 'rejected' THEN r.task_id END) AS rejectedCount,
            SUM(CASE WHEN a.provider_result_status = 'timeout' THEN 1 ELSE 0 END) AS timeoutCount,
            SUM(CASE WHEN a.provider_result_status = 'provider_error' THEN 1 ELSE 0 END)
              AS providerErrorCount,
            AVG(a.estimated_cost_usd_micros) AS avgCostMicros,
            AVG(a.latency_ms) AS avgLatencyMs,
            MAX(r.completed_at) AS lastAt
          FROM ai_task_runs r
          JOIN ai_task_attempts a ON a.task_id = r.task_id
          LEFT JOIN ai_task_feedback f ON f.task_id = r.task_id
          WHERE ${filter}
          GROUP BY a.provider_id, a.model_id`,
        )
        .bind(...binds)
        .all<Record<string, unknown>>(),
      this.db
        .prepare(
          `SELECT a.provider_id AS providerId, a.model_id AS modelId, f.scores_json AS scoresJson
          FROM ai_task_feedback f
          JOIN ai_task_runs r ON r.task_id = f.task_id
          JOIN ai_task_attempts a ON a.task_id = r.task_id
          WHERE ${filter} AND f.scores_json IS NOT NULL AND a.validation_passed`,
        )
        .bind(...binds)
        .all<Record<string, unknown>>(),
    ]);
    const qualityByModel = new Map<string, number[]>();
    for (const row of scores.results) {
      const key = `${row.providerId}/${row.modelId}`;
      const values = Object.values(parseJson<Record<string, number>>(row.scoresJson, {})).filter(
        (value): value is number => typeof value === "number",
      );
      qualityByModel.set(key, [...(qualityByModel.get(key) ?? []), ...values]);
    }
    const result = new Map<string, PerformanceEvidence>();
    for (const row of aggregates.results) {
      const key = `${row.providerId}/${row.modelId}`;
      const quality = qualityByModel.get(key) ?? [];
      result.set(key, {
        sampleCount: Number(row.sampleCount),
        successCount: Number(row.successCount),
        schemaPassCount: Number(row.schemaPassCount ?? 0),
        acceptedWithoutEditsCount: Number(row.acceptedCount),
        rejectionCount: Number(row.rejectedCount),
        averageQualityScore: quality.length
          ? quality.reduce((sum, value) => sum + value, 0) / quality.length
          : undefined,
        timeoutCount: Number(row.timeoutCount ?? 0),
        providerErrorCount: Number(row.providerErrorCount ?? 0),
        averageCostUsd: row.avgCostMicros == null ? undefined : Number(row.avgCostMicros) / 1_000_000,
        averageLatencyMs: row.avgLatencyMs == null ? undefined : Number(row.avgLatencyMs),
        mostRecentObservationAt: row.lastAt ? String(row.lastAt) : undefined,
      });
    }
    return result;
  }
}
