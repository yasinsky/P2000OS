import { workspaceDb } from "../workspace/server";
import { measureDbQuery } from "../monitoring";

type Row = Record<string, unknown>;
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export type RoutingModelRow = {
  providerId: string;
  modelId: string;
  attempts: number;
  succeeded: number;
  avgLatencyMs: number | null;
  costMicros: number;
};
export type RoutingTaskRow = {
  moduleId: string;
  taskKind: string;
  runs: number;
  completed: number;
  withFallback: number;
};
export type RoutingFailureRow = { category: string; count: number };

export type RoutingSummary = {
  totals: { runs: number; attempts: number; succeededAttempts: number; fallbackRuns: number };
  models: RoutingModelRow[];
  tasks: RoutingTaskRow[];
  failures: RoutingFailureRow[];
};

/** Router attempts and runs in [start, end). Prompts and outputs are never stored, so none are shown. */
export async function getRoutingSummary(start: Date, end: Date): Promise<RoutingSummary> {
  const from = start.toISOString();
  const to = end.toISOString();
  const [models, tasks, failures, totals] = await Promise.all([
    measureDbQuery("dashboards.routing.models", () => workspaceDb().prepare(`
      SELECT provider_id AS providerId, model_id AS modelId, COUNT(*) AS attempts,
        SUM(CASE WHEN provider_result_status = 'success' AND validation_passed = 1 THEN 1 ELSE 0 END) AS succeeded,
        AVG(latency_ms) AS avgLatencyMs,
        SUM(COALESCE(reported_cost_usd_micros, estimated_cost_usd_micros, 0)) AS costMicros
      FROM ai_task_attempts WHERE completed_at >= ? AND completed_at < ?
      GROUP BY provider_id, model_id ORDER BY costMicros DESC, attempts DESC
    `).bind(from, to).all<Row>()),
    measureDbQuery("dashboards.routing.tasks", () => workspaceDb().prepare(`
      SELECT r.module_id AS moduleId, r.task_kind AS taskKind, COUNT(*) AS runs,
        SUM(CASE WHEN r.final_status IN ('completed','completed_with_warnings') THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN (SELECT COUNT(*) FROM ai_task_attempts a WHERE a.task_id = r.task_id) > 1 THEN 1 ELSE 0 END) AS withFallback
      FROM ai_task_runs r WHERE r.created_at >= ? AND r.created_at < ?
      GROUP BY r.module_id, r.task_kind ORDER BY runs DESC
    `).bind(from, to).all<Row>()),
    measureDbQuery("dashboards.routing.failures", () => workspaceDb().prepare(`
      SELECT failure_category AS category, COUNT(*) AS count
      FROM ai_task_attempts
      WHERE completed_at >= ? AND completed_at < ? AND failure_category IS NOT NULL
      GROUP BY failure_category ORDER BY count DESC LIMIT 8
    `).bind(from, to).all<Row>()),
    measureDbQuery("dashboards.routing.totals", () => workspaceDb().prepare(`
      SELECT
        (SELECT COUNT(*) FROM ai_task_runs WHERE created_at >= ? AND created_at < ?) AS runs,
        (SELECT COUNT(*) FROM ai_task_attempts WHERE completed_at >= ? AND completed_at < ?) AS attempts,
        (SELECT COUNT(*) FROM ai_task_attempts WHERE completed_at >= ? AND completed_at < ?
          AND provider_result_status = 'success' AND validation_passed = 1) AS succeededAttempts,
        (SELECT COUNT(*) FROM ai_task_runs r WHERE r.created_at >= ? AND r.created_at < ?
          AND (SELECT COUNT(*) FROM ai_task_attempts a WHERE a.task_id = r.task_id) > 1) AS fallbackRuns
    `).bind(from, to, from, to, from, to, from, to).first<Row>()),
  ]);
  return {
    totals: {
      runs: number(totals?.runs),
      attempts: number(totals?.attempts),
      succeededAttempts: number(totals?.succeededAttempts),
      fallbackRuns: number(totals?.fallbackRuns),
    },
    models: models.results.map((row) => ({
      providerId: String(row.providerId),
      modelId: String(row.modelId),
      attempts: number(row.attempts),
      succeeded: number(row.succeeded),
      avgLatencyMs: row.avgLatencyMs == null ? null : number(row.avgLatencyMs),
      costMicros: number(row.costMicros),
    })),
    tasks: tasks.results.map((row) => ({
      moduleId: String(row.moduleId),
      taskKind: String(row.taskKind),
      runs: number(row.runs),
      completed: number(row.completed),
      withFallback: number(row.withFallback),
    })),
    failures: failures.results.map((row) => ({ category: String(row.category), count: number(row.count) })),
  };
}
