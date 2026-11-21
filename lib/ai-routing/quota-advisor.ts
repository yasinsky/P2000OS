import type { NormalizedAiTaskRequest, TaskKind } from "./contracts";

export const MIN_SAMPLE = 4;
export const SAMPLE_WINDOW = 20;
export const SAMPLE_MAX_AGE_DAYS = 14;
export const SAFETY_MULTIPLIER = 1.5;
export const OUTLIER_MULTIPLIER = 2;
export const DISMISS_DAYS = 7;
export const RESUGGEST_AFTER_ATTEMPTS = 10;
export const CI_PROFILE_SCAN_QUOTA_SCOPE = "competitor-intelligence:profile-scan";
export const CI_EVIDENCE_PROPOSAL_QUOTA_SCOPE =
  "competitor-intelligence:evidence-profile-proposal";

const MICROS_PER_USD = 1_000_000;
const MICROS_PER_CENT = 10_000;
const MINIMUM_SUGGESTION_MICROS = 100_000;

export type AiQuotaScopeType = "framework" | "task_kind";
export type AiQuotaCalibrationState =
  | "calibrating"
  | "suggested"
  | "accepted"
  | "custom";
export type AiQuotaDecision = "accept" | "custom" | "dismiss";

export interface AiQuotaScopeRef {
  scopeType: AiQuotaScopeType;
  scopeId: string;
}

export interface AiQuotaScopeRecord extends AiQuotaScopeRef {
  id: string;
  windowHours: number;
  quotaUsdMicros: number | null;
  suggestedUsdMicros: number | null;
  suggestedAt: string | null;
  sampleSizeAtSuggestion: number | null;
  calibrationState: AiQuotaCalibrationState;
  suggestionDismissedUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KnownAiQuotaScope extends AiQuotaScopeRef {
  moduleId?: string;
  taskKind?: string;
  frameworkId?: string;
}

export interface ScopeUsageSnapshot {
  completedCount: number;
  sampleCostsMicros: number[];
  trailingWindowCount: number;
  trailingWindowCostMicros: number;
  earliestCompletedAt: string | null;
}

export interface AiQuotaAdvisorRepository {
  ensureScope(scope: AiQuotaScopeRef, now: string): Promise<AiQuotaScopeRecord>;
  getScope(scope: AiQuotaScopeRef): Promise<AiQuotaScopeRecord | null>;
  listStoredScopes(): Promise<AiQuotaScopeRecord[]>;
  listKnownScopes(): Promise<KnownAiQuotaScope[]>;
  getScopeUsage(
    scope: AiQuotaScopeRef,
    options: { now: string; windowHours: number; sampleSince: string; sampleLimit: number },
  ): Promise<ScopeUsageSnapshot>;
  saveSuggestion(
    scope: AiQuotaScopeRef,
    input: { amountMicros: number; sampleSize: number; suggestedAt: string },
  ): Promise<void>;
  saveDecision(
    scope: AiQuotaScopeRef,
    input: {
      state?: AiQuotaCalibrationState;
      quotaUsdMicros?: number | null;
      dismissedUntil?: string | null;
      updatedAt: string;
    },
  ): Promise<void>;
  getTaskAttemptCosts(moduleId: string, taskKind: string, limit: number): Promise<number[]>;
}

export interface AiQuotaScopeView extends KnownAiQuotaScope {
  windowHours: number;
  calibrationState: AiQuotaCalibrationState;
  sampleSize: number;
  recentPricedSampleSize: number;
  quotaUsd: number | null;
  suggestedUsd: number | null;
  averageCostUsd: number | null;
  p90CostUsd: number | null;
  suggestedAt: string | null;
  sampleSizeAtSuggestion: number | null;
  suggestionDismissedUntil: string | null;
  suggestionAvailable: boolean;
}

export interface TaskCostEstimate {
  estimateUsd: number | null;
  basis: "historical" | "no_history";
  sampleSize: number;
}

export interface AiActionCostAdvice {
  estimate: TaskCostEstimate;
  ceilingUsd: number;
  quota: AiQuotaScopeView;
}

export interface QuotaCheckResult {
  allowed: boolean;
  failureCategory?: "TASK_BUDGET_EXCEEDED" | "WORKFLOW_BUDGET_EXCEEDED";
  reason?: string;
  quotaUsd?: number;
  spentUsd?: number;
}

export interface QuotaChecker {
  checkQuota(
    scopeType: AiQuotaScopeType,
    scopeId: string,
    estimatedCostUsd: number,
  ): Promise<QuotaCheckResult>;
}

function average(values: number[]) {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}

export function percentile90(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.9) - 1)];
}

export function calculateSuggestedQuotaMicros(
  costsMicros: number[],
  dailyVolume: number,
  absoluteMaxCostUsd: number,
) {
  if (costsMicros.length < MIN_SAMPLE) return null;
  const avgCost = average(costsMicros)!;
  const p90Cost = percentile90(costsMicros)!;
  const raw = Math.max(
    avgCost * dailyVolume,
    p90Cost * OUTLIER_MULTIPLIER,
  ) * SAFETY_MULTIPLIER;
  const rounded = Math.ceil(raw / MICROS_PER_CENT) * MICROS_PER_CENT;
  return Math.max(
    MINIMUM_SUGGESTION_MICROS,
    Math.min(rounded, Math.round(absoluteMaxCostUsd * MICROS_PER_USD)),
  );
}

export function taskKindScopeId(moduleId: string, taskKind: string) {
  return `${moduleId}:${taskKind}`;
}

export function quotaScopeForTask(
  task: Pick<NormalizedAiTaskRequest, "moduleId" | "taskKind" | "frameworkId">,
): AiQuotaScopeRef {
  return task.frameworkId
    ? { scopeType: "framework", scopeId: task.frameworkId }
    : {
        scopeType: "task_kind",
        scopeId: taskKindScopeId(task.moduleId, task.taskKind),
      };
}

function addHours(date: Date, hours: number) {
  return new Date(date.getTime() + hours * 3_600_000);
}

function toUsd(value: number | null) {
  return value == null ? null : value / MICROS_PER_USD;
}

const QUOTA_SNAPSHOT_TTL_MS = 30_000;

interface QuotaSnapshot {
  enforced: boolean;
  quotaUsd?: number;
  spentUsd?: number;
  windowHours: number;
}

export class AiQuotaAdvisor implements QuotaChecker {
  private readonly snapshots = new Map<
    string,
    { expiresAt: number; value: Promise<QuotaSnapshot> }
  >();

  constructor(
    private readonly repository: AiQuotaAdvisorRepository,
    private readonly absoluteMaxCostUsd: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async usage(scope: AiQuotaScopeRef, windowHours: number) {
    const now = this.now();
    return this.repository.getScopeUsage(scope, {
      now: now.toISOString(),
      windowHours,
      sampleSince: addHours(now, -24 * SAMPLE_MAX_AGE_DAYS).toISOString(),
      sampleLimit: SAMPLE_WINDOW,
    });
  }

  private view(
    row: AiQuotaScopeRecord,
    usage: ScopeUsageSnapshot,
    known: Partial<KnownAiQuotaScope> = {},
  ): AiQuotaScopeView {
    const now = this.now();
    const belowMinimum = usage.completedCount < MIN_SAMPLE;
    const calibrationState = belowMinimum ? "calibrating" : row.calibrationState;
    const dismissed = row.suggestionDismissedUntil != null
      && Date.parse(row.suggestionDismissedUntil) > now.getTime()
      && usage.completedCount < (row.sampleSizeAtSuggestion ?? 0) + RESUGGEST_AFTER_ATTEMPTS;
    return {
      scopeType: row.scopeType,
      scopeId: row.scopeId,
      moduleId: known.moduleId,
      taskKind: known.taskKind,
      frameworkId: known.frameworkId,
      windowHours: row.windowHours,
      calibrationState,
      sampleSize: usage.completedCount,
      recentPricedSampleSize: usage.sampleCostsMicros.length,
      quotaUsd: toUsd(row.quotaUsdMicros),
      suggestedUsd: toUsd(row.suggestedUsdMicros),
      averageCostUsd: toUsd(average(usage.sampleCostsMicros)),
      p90CostUsd: toUsd(percentile90(usage.sampleCostsMicros)),
      suggestedAt: row.suggestedAt,
      sampleSizeAtSuggestion: row.sampleSizeAtSuggestion,
      suggestionDismissedUntil: row.suggestionDismissedUntil,
      suggestionAvailable: calibrationState === "suggested" && !dismissed,
    };
  }

  private async refresh(
    scope: AiQuotaScopeRef,
    known: Partial<KnownAiQuotaScope> = {},
  ) {
    const now = this.now();
    let row = await this.repository.ensureScope(scope, now.toISOString());
    let usage = await this.usage(scope, row.windowHours);
    if (usage.completedCount < MIN_SAMPLE || usage.sampleCostsMicros.length < MIN_SAMPLE) {
      return this.view(row, usage, known);
    }
    if (row.calibrationState === "accepted" || row.calibrationState === "custom") {
      return this.view(row, usage, known);
    }
    const dismissalActive = row.suggestionDismissedUntil != null
      && Date.parse(row.suggestionDismissedUntil) > now.getTime()
      && usage.completedCount < (row.sampleSizeAtSuggestion ?? 0) + RESUGGEST_AFTER_ATTEMPTS;
    if (
      row.calibrationState === "suggested"
      && !row.suggestionDismissedUntil
      && usage.completedCount === row.sampleSizeAtSuggestion
    ) {
      return this.view(row, usage, known);
    }
    if (row.calibrationState === "suggested" && dismissalActive) {
      return this.view(row, usage, known);
    }
    const amountMicros = this.suggestedAmount(usage, now, row.windowHours);
    if (amountMicros == null) return this.view(row, usage, known);
    await this.repository.saveSuggestion(scope, {
      amountMicros,
      sampleSize: usage.completedCount,
      suggestedAt: now.toISOString(),
    });
    row = (await this.repository.getScope(scope)) ?? row;
    usage = await this.usage(scope, row.windowHours);
    return this.view(row, usage, known);
  }

  private suggestedAmount(usage: ScopeUsageSnapshot, now: Date, windowHours: number) {
    const hasLessThanOneWindowOfHistory = usage.earliestCompletedAt != null
      && Date.parse(usage.earliestCompletedAt) > addHours(now, -windowHours).getTime();
    const dailyVolume = hasLessThanOneWindowOfHistory
      ? usage.sampleCostsMicros.length
      : usage.trailingWindowCount;
    return calculateSuggestedQuotaMicros(
      usage.sampleCostsMicros,
      dailyVolume,
      this.absoluteMaxCostUsd,
    );
  }

  async getCalibrationState(scopeType: AiQuotaScopeType, scopeId: string) {
    return (await this.refresh({ scopeType, scopeId })).calibrationState;
  }

  async getScopeView(scopeType: AiQuotaScopeType, scopeId: string) {
    return this.refresh({ scopeType, scopeId });
  }

  async computeSuggestedQuota(scopeType: AiQuotaScopeType, scopeId: string) {
    const scope = { scopeType, scopeId } satisfies AiQuotaScopeRef;
    const row = await this.repository.ensureScope(scope, this.now().toISOString());
    const usage = await this.usage(scope, row.windowHours);
    if (usage.completedCount < MIN_SAMPLE || usage.sampleCostsMicros.length < MIN_SAMPLE) {
      return null;
    }
    const suggestedAt = this.now().toISOString();
    const amountMicros = this.suggestedAmount(usage, this.now(), row.windowHours);
    if (amountMicros == null) return null;
    await this.repository.saveSuggestion(scope, {
      amountMicros,
      sampleSize: usage.completedCount,
      suggestedAt,
    });
    return amountMicros / MICROS_PER_USD;
  }

  async recordDecision(
    scopeType: AiQuotaScopeType,
    scopeId: string,
    decision: AiQuotaDecision,
    customAmountUsd?: number,
  ) {
    const scope = { scopeType, scopeId } satisfies AiQuotaScopeRef;
    this.snapshots.delete(`${scopeType}:${scopeId}`);
    const current = await this.refresh(scope);
    const updatedAt = this.now().toISOString();
    if (decision === "accept") {
      if (current.calibrationState !== "suggested" || current.suggestedUsd == null) {
        throw new Error("This scope does not have an active quota suggestion to accept.");
      }
      await this.repository.saveDecision(scope, {
        state: "accepted",
        quotaUsdMicros: Math.round(current.suggestedUsd * MICROS_PER_USD),
        dismissedUntil: null,
        updatedAt,
      });
    } else if (decision === "custom") {
      if (
        current.calibrationState === "calibrating"
        || customAmountUsd == null
        || !Number.isFinite(customAmountUsd)
        || customAmountUsd <= 0
      ) {
        throw new Error("A positive custom quota is required after calibration.");
      }
      await this.repository.saveDecision(scope, {
        state: "custom",
        quotaUsdMicros: Math.round(customAmountUsd * MICROS_PER_USD),
        dismissedUntil: null,
        updatedAt,
      });
    } else {
      if (current.calibrationState !== "suggested") {
        throw new Error("Only an active quota suggestion can be dismissed.");
      }
      await this.repository.saveDecision(scope, {
        dismissedUntil: addHours(this.now(), DISMISS_DAYS * 24).toISOString(),
        updatedAt,
      });
    }
    return this.refresh(scope);
  }

  /**
   * One snapshot per scope, reused for QUOTA_SNAPSHOT_TTL_MS. Routing asks about the same
   * scope once per candidate model and again for every task of a workflow; each uncached
   * check costs several D1 queries. Spend can lag by at most the TTL.
   */
  private async quotaSnapshot(scope: AiQuotaScopeRef): Promise<QuotaSnapshot> {
    const key = `${scope.scopeType}:${scope.scopeId}`;
    const nowMs = this.now().getTime();
    const cached = this.snapshots.get(key);
    if (cached && cached.expiresAt > nowMs) return cached.value;
    const pending = (async (): Promise<QuotaSnapshot> => {
      const view = await this.refresh(scope);
      if (
        view.sampleSize < MIN_SAMPLE
        || (view.calibrationState !== "accepted" && view.calibrationState !== "custom")
        || view.quotaUsd == null
      ) {
        return { enforced: false, windowHours: view.windowHours };
      }
      const usage = await this.usage(scope, view.windowHours);
      return {
        enforced: true,
        quotaUsd: view.quotaUsd,
        windowHours: view.windowHours,
        spentUsd: usage.trailingWindowCostMicros / MICROS_PER_USD,
      };
    })();
    // Cache the promise so concurrent candidates share one lookup; drop it on failure.
    const entry = { expiresAt: nowMs + QUOTA_SNAPSHOT_TTL_MS, value: pending };
    this.snapshots.set(key, entry);
    try {
      return await pending;
    } catch (error) {
      this.snapshots.delete(key);
      throw error;
    }
  }

  async checkQuota(
    scopeType: AiQuotaScopeType,
    scopeId: string,
    estimatedCostUsd: number,
  ): Promise<QuotaCheckResult> {
    const view = await this.quotaSnapshot({ scopeType, scopeId });
    if (!view.enforced || view.quotaUsd == null || view.spentUsd == null) {
      return { allowed: true };
    }
    const spentUsd = view.spentUsd;
    if (spentUsd + estimatedCostUsd <= view.quotaUsd) return { allowed: true };
    const failureCategory = scopeType === "framework"
      ? "WORKFLOW_BUDGET_EXCEEDED"
      : "TASK_BUDGET_EXCEEDED";
    return {
      allowed: false,
      failureCategory,
      quotaUsd: view.quotaUsd,
      spentUsd,
      reason: `The ${view.windowHours}h ${scopeType.replace("_", " ")} quota for ${scopeId} would be exceeded.`,
    };
  }

  async estimateTaskCost(moduleId: string, taskKind: TaskKind | string): Promise<TaskCostEstimate> {
    const costs = await this.repository.getTaskAttemptCosts(moduleId, taskKind, 10);
    const mean = average(costs);
    return mean == null
      ? { estimateUsd: null, basis: "no_history", sampleSize: 0 }
      : {
          estimateUsd: mean / MICROS_PER_USD,
          basis: "historical",
          sampleSize: costs.length,
        };
  }

  async getActionCostAdvice(input: {
    scopeType: AiQuotaScopeType;
    scopeId: string;
    moduleId: string;
    taskKind: TaskKind | string;
    ceilingUsd: number;
  }): Promise<AiActionCostAdvice> {
    const [estimate, quota] = await Promise.all([
      this.estimateTaskCost(input.moduleId, input.taskKind),
      this.getScopeView(input.scopeType, input.scopeId),
    ]);
    return { estimate, ceilingUsd: input.ceilingUsd, quota };
  }

  async listScopes() {
    const [stored, known] = await Promise.all([
      this.repository.listStoredScopes(),
      this.repository.listKnownScopes(),
    ]);
    const knownByKey = new Map(
      known.map((scope) => [`${scope.scopeType}:${scope.scopeId}`, scope]),
    );
    const refs = new Map<string, AiQuotaScopeRef>();
    for (const scope of [...stored, ...known]) {
      refs.set(`${scope.scopeType}:${scope.scopeId}`, {
        scopeType: scope.scopeType,
        scopeId: scope.scopeId,
      });
    }
    const views = await Promise.all([...refs].map(([key, scope]) =>
      this.refresh(scope, knownByKey.get(key))
    ));
    return views.sort((left, right) =>
      `${left.scopeType}:${left.scopeId}`.localeCompare(`${right.scopeType}:${right.scopeId}`)
    );
  }
}

function rowToScope(row: Record<string, unknown>): AiQuotaScopeRecord {
  return {
    id: String(row.id),
    scopeType: row.scope_type as AiQuotaScopeType,
    scopeId: String(row.scope_id),
    windowHours: Number(row.window_hours),
    quotaUsdMicros: row.quota_usd_micros == null ? null : Number(row.quota_usd_micros),
    suggestedUsdMicros:
      row.suggested_usd_micros == null ? null : Number(row.suggested_usd_micros),
    suggestedAt: row.suggested_at == null ? null : String(row.suggested_at),
    sampleSizeAtSuggestion:
      row.sample_size_at_suggestion == null ? null : Number(row.sample_size_at_suggestion),
    calibrationState: row.calibration_state as AiQuotaCalibrationState,
    suggestionDismissedUntil:
      row.suggestion_dismissed_until == null ? null : String(row.suggestion_dismissed_until),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/**
 * Index-friendly scope predicate: `ai_task_runs_module_kind_idx` serves task_kind scopes and
 * `ai_task_runs_framework_idx` serves framework scopes. A concatenated `module_id || ':' ||
 * task_kind` comparison cannot use an index and read the whole runs table on every check.
 * Task kinds never contain ':', so the id splits at the last one.
 */
function scopeSql(scope: AiQuotaScopeRef): { where: string; binds: string[] } {
  if (scope.scopeType === "framework") {
    return { where: "r.framework_id = ?", binds: [scope.scopeId] };
  }
  const split = scope.scopeId.lastIndexOf(":");
  const moduleId = split < 0 ? scope.scopeId : scope.scopeId.slice(0, split);
  const taskKind = split < 0 ? "" : scope.scopeId.slice(split + 1);
  return {
    where: "r.framework_id IS NULL AND r.module_id = ? AND r.task_kind = ?",
    binds: [moduleId, taskKind],
  };
}

export class D1AiQuotaAdvisorRepository implements AiQuotaAdvisorRepository {
  constructor(private readonly db: D1Database) {}

  async ensureScope(scope: AiQuotaScopeRef, now: string) {
    await this.db.prepare(
      `INSERT INTO ai_quota_scopes (
        id, scope_type, scope_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(scope_type, scope_id) DO NOTHING`,
    ).bind(crypto.randomUUID(), scope.scopeType, scope.scopeId, now, now).run();
    return (await this.getScope(scope))!;
  }

  async getScope(scope: AiQuotaScopeRef) {
    const row = await this.db.prepare(
      `SELECT * FROM ai_quota_scopes WHERE scope_type = ? AND scope_id = ? LIMIT 1`,
    ).bind(scope.scopeType, scope.scopeId).first<Record<string, unknown>>();
    return row ? rowToScope(row) : null;
  }

  async listStoredScopes() {
    const result = await this.db.prepare(
      "SELECT * FROM ai_quota_scopes ORDER BY scope_type, scope_id",
    ).all<Record<string, unknown>>();
    return result.results.map(rowToScope);
  }

  async listKnownScopes(): Promise<KnownAiQuotaScope[]> {
    const result = await this.db.prepare(
      `SELECT
        CASE WHEN framework_id IS NULL THEN 'task_kind' ELSE 'framework' END AS scopeType,
        CASE WHEN framework_id IS NULL THEN module_id || ':' || task_kind ELSE framework_id END AS scopeId,
        module_id AS moduleId,
        task_kind AS taskKind,
        framework_id AS frameworkId
      FROM ai_task_runs
      GROUP BY scopeType, scopeId, moduleId, taskKind, frameworkId
      ORDER BY scopeType, scopeId`,
    ).all<Record<string, unknown>>();
    return result.results.map((row) => ({
      scopeType: row.scopeType as AiQuotaScopeType,
      scopeId: String(row.scopeId),
      moduleId: row.moduleId == null ? undefined : String(row.moduleId),
      taskKind: row.taskKind == null ? undefined : String(row.taskKind),
      frameworkId: row.frameworkId == null ? undefined : String(row.frameworkId),
    }));
  }

  async getScopeUsage(
    scope: AiQuotaScopeRef,
    options: { now: string; windowHours: number; sampleSince: string; sampleLimit: number },
  ): Promise<ScopeUsageSnapshot> {
    const cutoff = addHours(new Date(options.now), -options.windowHours).toISOString();
    const { where, binds } = scopeSql(scope);
    const [aggregate, sample] = await Promise.all([
      this.db.prepare(
        `SELECT COUNT(*) AS completedCount, MIN(a.completed_at) AS earliestCompletedAt,
          SUM(CASE WHEN a.completed_at >= ? THEN 1 ELSE 0 END) AS trailingWindowCount,
          SUM(CASE WHEN a.completed_at >= ?
            THEN COALESCE(a.reported_cost_usd_micros, a.estimated_cost_usd_micros, 0)
            ELSE 0 END) AS trailingWindowCostMicros
        FROM ai_task_attempts a
        JOIN ai_task_runs r ON r.task_id = a.task_id
        WHERE ${where} AND a.completed_at <= ?`,
      ).bind(cutoff, cutoff, ...binds, options.now).first<Record<string, unknown>>(),
      this.db.prepare(
        `SELECT COALESCE(a.reported_cost_usd_micros, a.estimated_cost_usd_micros) AS costMicros
        FROM ai_task_attempts a
        JOIN ai_task_runs r ON r.task_id = a.task_id
        WHERE ${where} AND a.completed_at >= ? AND a.completed_at <= ?
          AND COALESCE(a.reported_cost_usd_micros, a.estimated_cost_usd_micros) IS NOT NULL
        ORDER BY a.completed_at DESC, a.id DESC LIMIT ?`,
      ).bind(...binds, options.sampleSince, options.now, options.sampleLimit)
        .all<Record<string, unknown>>(),
    ]);
    return {
      completedCount: Number(aggregate?.completedCount ?? 0),
      sampleCostsMicros: sample.results.map((row) => Number(row.costMicros)),
      trailingWindowCount: Number(aggregate?.trailingWindowCount ?? 0),
      trailingWindowCostMicros: Number(aggregate?.trailingWindowCostMicros ?? 0),
      earliestCompletedAt:
        aggregate?.earliestCompletedAt == null ? null : String(aggregate.earliestCompletedAt),
    };
  }

  async saveSuggestion(
    scope: AiQuotaScopeRef,
    input: { amountMicros: number; sampleSize: number; suggestedAt: string },
  ) {
    await this.db.prepare(
      `UPDATE ai_quota_scopes SET suggested_usd_micros = ?, suggested_at = ?,
        sample_size_at_suggestion = ?, calibration_state = 'suggested',
        suggestion_dismissed_until = NULL, updated_at = ?
      WHERE scope_type = ? AND scope_id = ?`,
    ).bind(
      input.amountMicros,
      input.suggestedAt,
      input.sampleSize,
      input.suggestedAt,
      scope.scopeType,
      scope.scopeId,
    ).run();
  }

  async saveDecision(
    scope: AiQuotaScopeRef,
    input: {
      state?: AiQuotaCalibrationState;
      quotaUsdMicros?: number | null;
      dismissedUntil?: string | null;
      updatedAt: string;
    },
  ) {
    await this.db.prepare(
      `UPDATE ai_quota_scopes SET
        calibration_state = COALESCE(?, calibration_state),
        quota_usd_micros = CASE WHEN ? = 1 THEN ? ELSE quota_usd_micros END,
        suggestion_dismissed_until = CASE WHEN ? = 1 THEN ? ELSE suggestion_dismissed_until END,
        updated_at = ?
      WHERE scope_type = ? AND scope_id = ?`,
    ).bind(
      input.state ?? null,
      "quotaUsdMicros" in input ? 1 : 0,
      input.quotaUsdMicros ?? null,
      "dismissedUntil" in input ? 1 : 0,
      input.dismissedUntil ?? null,
      input.updatedAt,
      scope.scopeType,
      scope.scopeId,
    ).run();
  }

  async getTaskAttemptCosts(moduleId: string, taskKind: string, limit: number) {
    const result = await this.db.prepare(
      `SELECT COALESCE(a.reported_cost_usd_micros, a.estimated_cost_usd_micros) AS costMicros
      FROM ai_task_attempts a
      JOIN ai_task_runs r ON r.task_id = a.task_id
      WHERE r.module_id = ? AND r.task_kind = ?
        AND COALESCE(a.reported_cost_usd_micros, a.estimated_cost_usd_micros) IS NOT NULL
      ORDER BY a.completed_at DESC, a.id DESC LIMIT ?`,
    ).bind(moduleId, taskKind, limit).all<Record<string, unknown>>();
    return result.results.map((row) => Number(row.costMicros));
  }
}

export interface InMemoryQuotaAttempt {
  moduleId: string;
  taskKind: string;
  frameworkId?: string;
  completedAt: string;
  reportedCostUsdMicros?: number | null;
  estimatedCostUsdMicros?: number | null;
}

export class InMemoryAiQuotaAdvisorRepository implements AiQuotaAdvisorRepository {
  readonly scopes = new Map<string, AiQuotaScopeRecord>();
  readonly attempts: InMemoryQuotaAttempt[] = [];

  private key(scope: AiQuotaScopeRef) {
    return `${scope.scopeType}:${scope.scopeId}`;
  }

  private matches(scope: AiQuotaScopeRef, attempt: InMemoryQuotaAttempt) {
    return scope.scopeType === "framework"
      ? attempt.frameworkId === scope.scopeId
      : !attempt.frameworkId && taskKindScopeId(attempt.moduleId, attempt.taskKind) === scope.scopeId;
  }

  addAttempt(attempt: InMemoryQuotaAttempt) {
    this.attempts.push(attempt);
  }

  async ensureScope(scope: AiQuotaScopeRef, now: string) {
    const key = this.key(scope);
    if (!this.scopes.has(key)) {
      this.scopes.set(key, {
        ...scope,
        id: crypto.randomUUID(),
        windowHours: 24,
        quotaUsdMicros: null,
        suggestedUsdMicros: null,
        suggestedAt: null,
        sampleSizeAtSuggestion: null,
        calibrationState: "calibrating",
        suggestionDismissedUntil: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    return structuredClone(this.scopes.get(key)!);
  }

  async getScope(scope: AiQuotaScopeRef) {
    const row = this.scopes.get(this.key(scope));
    return row ? structuredClone(row) : null;
  }

  async listStoredScopes() {
    return [...this.scopes.values()].map((row) => structuredClone(row));
  }

  async listKnownScopes(): Promise<KnownAiQuotaScope[]> {
    const scopes = new Map<string, KnownAiQuotaScope>();
    for (const attempt of this.attempts) {
      const scope: KnownAiQuotaScope = attempt.frameworkId
        ? {
            scopeType: "framework",
            scopeId: attempt.frameworkId,
            frameworkId: attempt.frameworkId,
            moduleId: attempt.moduleId,
            taskKind: attempt.taskKind,
          }
        : {
            scopeType: "task_kind",
            scopeId: taskKindScopeId(attempt.moduleId, attempt.taskKind),
            moduleId: attempt.moduleId,
            taskKind: attempt.taskKind,
          };
      scopes.set(this.key(scope), scope);
    }
    return [...scopes.values()];
  }

  async getScopeUsage(
    scope: AiQuotaScopeRef,
    options: { now: string; windowHours: number; sampleSince: string; sampleLimit: number },
  ): Promise<ScopeUsageSnapshot> {
    const now = Date.parse(options.now);
    const cutoff = addHours(new Date(options.now), -options.windowHours).getTime();
    const matched = this.attempts
      .filter((attempt) => this.matches(scope, attempt) && Date.parse(attempt.completedAt) <= now)
      .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt));
    const cost = (attempt: InMemoryQuotaAttempt) =>
      attempt.reportedCostUsdMicros ?? attempt.estimatedCostUsdMicros ?? null;
    return {
      completedCount: matched.length,
      sampleCostsMicros: matched
        .filter((attempt) => Date.parse(attempt.completedAt) >= Date.parse(options.sampleSince))
        .flatMap((attempt) => cost(attempt) == null ? [] : [cost(attempt)!])
        .slice(0, options.sampleLimit),
      trailingWindowCount: matched.filter(
        (attempt) => Date.parse(attempt.completedAt) >= cutoff,
      ).length,
      trailingWindowCostMicros: matched
        .filter((attempt) => Date.parse(attempt.completedAt) >= cutoff)
        .reduce((total, attempt) => total + (cost(attempt) ?? 0), 0),
      earliestCompletedAt: matched.length ? matched.at(-1)!.completedAt : null,
    };
  }

  async saveSuggestion(
    scope: AiQuotaScopeRef,
    input: { amountMicros: number; sampleSize: number; suggestedAt: string },
  ) {
    const row = this.scopes.get(this.key(scope))!;
    Object.assign(row, {
      suggestedUsdMicros: input.amountMicros,
      suggestedAt: input.suggestedAt,
      sampleSizeAtSuggestion: input.sampleSize,
      calibrationState: "suggested" as const,
      suggestionDismissedUntil: null,
      updatedAt: input.suggestedAt,
    });
  }

  async saveDecision(
    scope: AiQuotaScopeRef,
    input: {
      state?: AiQuotaCalibrationState;
      quotaUsdMicros?: number | null;
      dismissedUntil?: string | null;
      updatedAt: string;
    },
  ) {
    const row = this.scopes.get(this.key(scope))!;
    if (input.state) row.calibrationState = input.state;
    if ("quotaUsdMicros" in input) row.quotaUsdMicros = input.quotaUsdMicros ?? null;
    if ("dismissedUntil" in input) {
      row.suggestionDismissedUntil = input.dismissedUntil ?? null;
    }
    row.updatedAt = input.updatedAt;
  }

  async getTaskAttemptCosts(moduleId: string, taskKind: string, limit: number) {
    return this.attempts
      .filter((attempt) => attempt.moduleId === moduleId && attempt.taskKind === taskKind)
      .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt))
      .flatMap((attempt) => {
        const cost = attempt.reportedCostUsdMicros ?? attempt.estimatedCostUsdMicros;
        return cost == null ? [] : [cost];
      })
      .slice(0, limit);
  }
}
