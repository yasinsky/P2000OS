export type CostLabTelemetryStatus = {
  status: "operational" | "degraded";
  total_router_attempts: number;
  recent_router_attempts: number;
  total_usage_events: number;
  recent_usage_events: number;
  unmapped_router_attempts: number;
  last_router_attempt_at: string | null;
  last_cost_lab_ingestion_at: string | null;
  last_router_usage_at: string | null;
  internal_sink: "enabled" | "degraded";
  repair_endpoint: string;
};

type TelemetryCounts = Omit<
  CostLabTelemetryStatus,
  "status" | "internal_sink" | "repair_endpoint"
>;

export function evaluateCostLabTelemetry(
  counts: TelemetryCounts,
  toleranceMs = 5_000,
): CostLabTelemetryStatus {
  const lastAttempt = counts.last_router_attempt_at
    ? new Date(counts.last_router_attempt_at).getTime()
    : null;
  const lastRouterUsage = counts.last_router_usage_at
    ? new Date(counts.last_router_usage_at).getTime()
    : null;
  const latestAttemptMissing =
    lastAttempt != null &&
    Number.isFinite(lastAttempt) &&
    (lastRouterUsage == null ||
      !Number.isFinite(lastRouterUsage) ||
      lastAttempt - lastRouterUsage > toleranceMs);
  const degraded =
    counts.unmapped_router_attempts > 0 || latestAttemptMissing;
  return {
    ...counts,
    status: degraded ? "degraded" : "operational",
    internal_sink: degraded ? "degraded" : "enabled",
    repair_endpoint:
      "POST /api/v1/usage-events/reconcile-router-attempts",
  };
}

export async function getCostLabTelemetryStatus(
  db: D1Database,
  now = new Date(),
): Promise<CostLabTelemetryStatus> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1_000).toISOString();
  const [attempts, events, gap, latest] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS total,
          SUM(CASE WHEN completed_at >= ? THEN 1 ELSE 0 END) AS recent,
          MAX(completed_at) AS latest
        FROM ai_task_attempts`,
      )
      .bind(cutoff)
      .first<{ total: number; recent: number | null; latest: string | null }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS total,
          SUM(CASE WHEN timestamp >= ? THEN 1 ELSE 0 END) AS recent,
          MAX(received_at) AS latest
        FROM usage_events`,
      )
      .bind(cutoff)
      .first<{ total: number; recent: number | null; latest: string | null }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS count
        FROM ai_task_attempts a
        WHERE NOT EXISTS (
          SELECT 1 FROM usage_events u
          WHERE u.external_event_id =
            a.task_id || ':' || a.attempt_number || ':' || a.attempt_type
        )`,
      )
      .first<{ count: number }>(),
    db
      .prepare(
        `SELECT MAX(u.timestamp) AS latest
        FROM ai_task_attempts a
        JOIN usage_events u
          ON u.external_event_id =
            a.task_id || ':' || a.attempt_number || ':' || a.attempt_type`,
      )
      .first<{ latest: string | null }>(),
  ]);
  return evaluateCostLabTelemetry({
    total_router_attempts: Number(attempts?.total ?? 0),
    recent_router_attempts: Number(attempts?.recent ?? 0),
    total_usage_events: Number(events?.total ?? 0),
    recent_usage_events: Number(events?.recent ?? 0),
    unmapped_router_attempts: Number(gap?.count ?? 0),
    last_router_attempt_at: attempts?.latest ?? null,
    last_cost_lab_ingestion_at: events?.latest ?? null,
    last_router_usage_at: latest?.latest ?? null,
  });
}
