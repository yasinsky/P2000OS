import type { QuotaChecker } from "./ai-routing/quota-advisor";

/**
 * The workspace's monthly spend cap, in USD. It is the active row of `budgets`, measured
 * against recorded usage this UTC month, and it stops AI and search before they run.
 * Only recorded usage counts: a provider that reports nothing cannot reach the cap.
 */

const MICROS_PER_USD = 1_000_000;
const PROJECT_ID = "project-pmm-os";
const WARNING_THRESHOLDS = "[50,80,100]";

export interface MonthlyCapState {
  capUsd: number | null;
  spentUsd: number;
  exceeded: boolean;
}

export class MonthlyCapReachedError extends Error {
  constructor(readonly state: MonthlyCapState) {
    super(`This month's spend cap of $${state.capUsd?.toFixed(2)} is reached ($${state.spentUsd.toFixed(2)} used). Raise it in Settings to continue.`);
  }
}

export function monthStart(now: Date) {
  return `${now.toISOString().slice(0, 7)}-01T00:00:00.000Z`;
}

export async function readMonthlyCap(db: D1Database, now = new Date()): Promise<MonthlyCapState> {
  const today = now.toISOString().slice(0, 10);
  const [budget, usage] = await Promise.all([
    db.prepare(`
      SELECT amount_micros AS amountMicros FROM budgets
      WHERE project_id = ? AND currency = 'USD' AND active_from <= ? AND (active_to IS NULL OR active_to >= ?)
      ORDER BY active_from DESC LIMIT 1
    `).bind(PROJECT_ID, today, today).first<{ amountMicros: number }>(),
    db.prepare(`
      SELECT COALESCE(SUM(COALESCE(confirmed_cost_usd_micros, provider_reported_cost_usd_micros, estimated_cost_usd_micros)), 0) AS micros
      FROM usage_events WHERE timestamp >= ?
    `).bind(monthStart(now)).first<{ micros: number }>(),
  ]);
  const capUsd = budget ? Number(budget.amountMicros) / MICROS_PER_USD : null;
  const spentUsd = Number(usage?.micros ?? 0) / MICROS_PER_USD;
  return { capUsd, spentUsd, exceeded: capUsd != null && spentUsd >= capUsd };
}

/** Replaces the active cap; null removes it. Earlier caps stay as history. */
export async function saveMonthlyCap(db: D1Database, capUsd: number | null, now = new Date()) {
  if (capUsd != null && (!Number.isFinite(capUsd) || capUsd <= 0 || capUsd > 1_000)) {
    throw new RangeError("Enter a monthly cap between $0.01 and $1,000.");
  }
  const today = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  await db.batch([
    db.prepare("DELETE FROM budgets WHERE project_id = ? AND active_from = ?").bind(PROJECT_ID, today),
    db.prepare("UPDATE budgets SET active_to = ? WHERE project_id = ? AND active_to IS NULL").bind(yesterday, PROJECT_ID),
    ...(capUsd == null ? [] : [db.prepare(`
      INSERT INTO budgets (id, project_id, period_type, amount_micros, currency, warning_thresholds_json, active_from, active_to)
      VALUES (?, ?, 'monthly', ?, 'USD', ?, ?, NULL)
    `).bind(crypto.randomUUID(), PROJECT_ID, Math.round(capUsd * MICROS_PER_USD), WARNING_THRESHOLDS, today)]),
  ]);
  return readMonthlyCap(db, now);
}

export async function assertWithinMonthlyCap(db: D1Database, now = new Date()) {
  const state = await readMonthlyCap(db, now);
  if (state.exceeded) throw new MonthlyCapReachedError(state);
}

/** Puts the cap in front of the per-task quotas, so every routed AI task is covered. */
export function withMonthlyCap(db: D1Database, quotas: QuotaChecker): QuotaChecker {
  return {
    async checkQuota(scopeType, scopeId, estimatedCostUsd) {
      const state = await readMonthlyCap(db);
      if (state.capUsd != null && state.spentUsd + estimatedCostUsd > state.capUsd) {
        return {
          allowed: false,
          failureCategory: "WORKFLOW_BUDGET_EXCEEDED",
          quotaUsd: state.capUsd,
          spentUsd: state.spentUsd,
          reason: "The monthly spend cap would be exceeded.",
        };
      }
      return quotas.checkQuota(scopeType, scopeId, estimatedCostUsd);
    },
  };
}
