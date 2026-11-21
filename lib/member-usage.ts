import { monthStart, readMonthlyCap, type MonthlyCapState } from "./monthly-cap";

/**
 * "My usage": one person's own month, read from their own workspace database. It shows their
 * spend against their allowance, what they used it on, and recent AI tasks with the outcome in
 * plain words. It carries no other person's data, and no provider keys or prompts.
 */

const COST = "COALESCE(confirmed_cost_usd_micros, provider_reported_cost_usd_micros, estimated_cost_usd_micros, 0)";
const n = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export interface MemberUsageByTask { module: string; task: string; calls: number; failed: number; costUsd: number }
export interface MemberRecentRun {
  taskId: string;
  at: string;
  module: string;
  taskKind: string;
  outcome: string;
  tone: "success" | "warning" | "danger" | "neutral";
  model: string | null;
  attempts: number;
  costUsd: number;
}
export interface MemberUsage {
  month: string;
  cap: MonthlyCapState;
  ownKeySpendUsd: number;
  byTask: MemberUsageByTask[];
  recent: MemberRecentRun[];
}

/** Keyed by the codes the router stores in `failure_category` (see `failureCode` in the execution controller). */
const reasons: Record<string, string> = {
  PROVIDER_TIMEOUT: "the model took too long",
  PROVIDER_RATE_LIMIT: "the provider was rate limiting requests",
  PROVIDER_AUTH_ERROR: "a provider key was refused",
  PROVIDER_REQUEST_REJECTED: "the provider rejected the request",
  WORKER_SUBREQUEST_LIMIT: "the app used up its per-request allowance of outbound calls",
  PROVIDER_UNAVAILABLE: "the provider was unavailable or gave an unusable reply",
  OUTPUT_PARSE_FAILED: "the reply was not valid JSON",
  OUTPUT_SCHEMA_FAILED: "the reply did not match the expected format",
  OUTPUT_QUALITY_FAILED: "the reply was cut off or failed a content check",
  TASK_BUDGET_EXCEEDED: "a spend limit would have been exceeded",
  WORKFLOW_BUDGET_EXCEEDED: "a spend limit would have been exceeded",
};

/** Plain-language outcome for a run; never exposes raw error text. */
export function describeRunOutcome(finalStatus: string | null, attempts: number, failureCategory: string | null): { text: string; tone: MemberRecentRun["tone"] } {
  const reason = failureCategory ? reasons[failureCategory] ?? "an unexpected problem" : null;
  if (finalStatus === "completed" || finalStatus === "completed_with_warnings") {
    const warn = finalStatus === "completed_with_warnings" ? " with warnings" : "";
    return attempts > 1
      ? { text: `Done${warn} after retrying${reason ? `: the first try failed because ${reason}` : ""}`, tone: "warning" }
      : { text: `Done${warn}`, tone: finalStatus === "completed" ? "success" : "warning" };
  }
  if (finalStatus == null) return { text: "Still running or never finished", tone: "neutral" };
  return { text: `Failed${reason ? ` because ${reason}` : ""}${attempts > 1 ? ` (${attempts} tries)` : ""}`, tone: "danger" };
}

export async function getMemberUsage(db: D1Database, now = new Date()): Promise<MemberUsage> {
  const since = monthStart(now);
  const [cap, byTask, own, recent] = await Promise.all([
    readMonthlyCap(db, now),
    db.prepare(`
      SELECT module, task, COUNT(*) AS calls, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed, SUM(${COST}) AS micros
      FROM usage_events WHERE timestamp >= ? GROUP BY module, task ORDER BY micros DESC LIMIT 20
    `).bind(since).all<Record<string, unknown>>(),
    db.prepare(`SELECT COALESCE(SUM(${COST}), 0) AS micros FROM usage_events WHERE timestamp >= ? AND key_source <> 'pooled'`).bind(since).first<Record<string, unknown>>(),
    db.prepare(`
      SELECT r.task_id AS taskId, r.created_at AS at, r.module_id AS module, r.task_kind AS taskKind, r.final_status AS finalStatus,
        (SELECT COUNT(*) FROM ai_task_attempts a WHERE a.task_id = r.task_id) AS attempts,
        (SELECT COALESCE(SUM(COALESCE(reported_cost_usd_micros, estimated_cost_usd_micros, 0)), 0) FROM ai_task_attempts a WHERE a.task_id = r.task_id) AS micros,
        (SELECT a.model_id FROM ai_task_attempts a WHERE a.task_id = r.task_id ORDER BY a.validation_passed DESC, a.attempt_number DESC LIMIT 1) AS model,
        (SELECT a.failure_category FROM ai_task_attempts a WHERE a.task_id = r.task_id AND a.failure_category IS NOT NULL ORDER BY a.attempt_number LIMIT 1) AS failure
      FROM ai_task_runs r ORDER BY r.created_at DESC LIMIT 25
    `).all<Record<string, unknown>>(),
  ]);
  return {
    month: since.slice(0, 7),
    cap,
    ownKeySpendUsd: n(own?.micros) / 1_000_000,
    byTask: (byTask.results ?? []).map((row) => ({ module: String(row.module), task: String(row.task), calls: n(row.calls), failed: n(row.failed), costUsd: n(row.micros) / 1_000_000 })),
    recent: (recent.results ?? []).map((row) => {
      const attempts = n(row.attempts);
      const outcome = describeRunOutcome(row.finalStatus == null ? null : String(row.finalStatus), attempts, row.failure == null ? null : String(row.failure));
      return {
        taskId: String(row.taskId), at: String(row.at), module: String(row.module), taskKind: String(row.taskKind),
        outcome: outcome.text, tone: outcome.tone, model: row.model == null ? null : String(row.model), attempts, costUsd: n(row.micros) / 1_000_000,
      };
    }),
  };
}
