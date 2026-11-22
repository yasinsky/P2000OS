import type { QuotaChecker } from "./ai-routing/quota-advisor";
import type { CredentialProvider } from "./credentials/catalog";
import { resolveKey } from "./credentials/runtime";
import { activeWorkspace } from "./workspace/context";

/**
 * The workspace's monthly spend cap, in USD. It is the active row of `budgets`, measured
 * against recorded usage this UTC month, and it stops AI and search before they run.
 * Only recorded usage counts: a provider that reports nothing cannot reach the cap.
 *
 * The cap guards the shared (pooled) keys, so only spend paid from them counts. A member's cap is
 * the allowance the admin set for them, and they can lower it but not raise it.
 */

const MICROS_PER_USD = 1_000_000;
const PROJECT_ID = "project-pmm-os";
const WARNING_THRESHOLDS = "[50,80,100]";

export interface MonthlyCapState {
  capUsd: number | null;
  spentUsd: number;
  exceeded: boolean;
  /** True when the cap is the admin-set allowance for this member rather than their own setting. */
  fixedByAdmin?: boolean;
}

export class MonthlyCapReachedError extends Error {
  constructor(readonly state: MonthlyCapState) {
    super(`This month's spend cap of $${state.capUsd?.toFixed(2)} is reached ($${state.spentUsd.toFixed(2)} used). Raise it in Settings to continue.`);
  }
}

export function monthStart(now: Date) {
  return `${now.toISOString().slice(0, 7)}-01T00:00:00.000Z`;
}

interface CapInputs { own: number | null; spentUsd: number }

async function readCapInputs(db: D1Database, now: Date): Promise<CapInputs> {
  const today = now.toISOString().slice(0, 10);
  const [budget, usage] = await Promise.all([
    db.prepare(`
      SELECT amount_micros AS amountMicros FROM budgets
      WHERE project_id = ? AND currency = 'USD' AND active_from <= ? AND (active_to IS NULL OR active_to >= ?)
      ORDER BY active_from DESC LIMIT 1
    `).bind(PROJECT_ID, today, today).first<{ amountMicros: number }>(),
    db.prepare(`
      SELECT COALESCE(SUM(COALESCE(confirmed_cost_usd_micros, provider_reported_cost_usd_micros, estimated_cost_usd_micros)), 0) AS micros
      FROM usage_events WHERE timestamp >= ? AND key_source = 'pooled'
    `).bind(monthStart(now)).first<{ micros: number }>(),
  ]);
  return {
    own: budget ? Number(budget.amountMicros) / MICROS_PER_USD : null,
    spentUsd: Number(usage?.micros ?? 0) / MICROS_PER_USD,
  };
}

function capState({ own, spentUsd }: CapInputs): MonthlyCapState {
  const allowance = activeWorkspace()?.role === "member" ? activeWorkspace()!.pooledCapUsd : null;
  const capUsd = allowance == null ? own : own == null ? allowance : Math.min(own, allowance);
  return { capUsd, spentUsd, exceeded: capUsd != null && spentUsd >= capUsd, ...(allowance != null ? { fixedByAdmin: own == null || allowance <= own } : {}) };
}

export async function readMonthlyCap(db: D1Database, now = new Date()): Promise<MonthlyCapState> {
  return capState(await readCapInputs(db, now));
}

/**
 * Every routed AI task checks the cap, and each check sums the month's pooled usage. Within one
 * isolate the cap and spend are reused for a short time, so a burst of tasks reads them once. The
 * allowance is applied afresh each time, and saving a cap clears the reuse. Spend can lag by at
 * most the TTL, which is small against a monthly cap.
 */
export const CAP_CACHE_TTL_MS = 30_000;
const capCache = new WeakMap<D1Database, { at: number; inputs: Promise<CapInputs> }>();

async function readMonthlyCapCached(db: D1Database, now = new Date()): Promise<MonthlyCapState> {
  const hit = capCache.get(db);
  if (hit && now.getTime() - hit.at >= 0 && now.getTime() - hit.at < CAP_CACHE_TTL_MS) {
    try { return capState(await hit.inputs); } catch { /* fall through to a fresh read */ }
  }
  const inputs = readCapInputs(db, now);
  capCache.set(db, { at: now.getTime(), inputs });
  try { return capState(await inputs); } catch (error) {
    if (capCache.get(db)?.inputs === inputs) capCache.delete(db);
    throw error;
  }
}

/** Replaces the active cap; null removes it. Earlier caps stay as history. */
export async function saveMonthlyCap(db: D1Database, capUsd: number | null, now = new Date()) {
  if (capUsd != null && (!Number.isFinite(capUsd) || capUsd <= 0 || capUsd > 1_000)) {
    throw new RangeError("Enter a monthly cap between $0.01 and $1,000.");
  }
  capCache.delete(db);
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

/**
 * Spend only counts against the cap when it would be paid from a shared key. If every provider
 * the call could use runs on the workspace's own key, the cap does not apply.
 */
export function spendsPooledKeys(providers: CredentialProvider[]) {
  const resolved = providers.map((provider) => resolveKey(provider)).filter(Boolean);
  return resolved.length === 0 || resolved.some((key) => key!.source === "pooled");
}

export async function assertWithinMonthlyCap(db: D1Database, now = new Date(), providers?: CredentialProvider[]) {
  if (providers && !spendsPooledKeys(providers)) return;
  const state = await readMonthlyCapCached(db, now);
  if (state.exceeded) throw new MonthlyCapReachedError(state);
}

/** Puts the cap in front of the per-task quotas, so every routed AI task is covered. */
export function withMonthlyCap(db: D1Database, quotas: QuotaChecker, providers?: CredentialProvider[]): QuotaChecker {
  return {
    async checkQuota(scopeType, scopeId, estimatedCostUsd) {
      if (providers && !spendsPooledKeys(providers)) return quotas.checkQuota(scopeType, scopeId, estimatedCostUsd);
      const state = await readMonthlyCapCached(db);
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
