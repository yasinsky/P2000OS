import { type Workspace, type WorkspaceEnv, bindingNameFor } from "./workspace/context";

/**
 * Admin view: what each person's workspace consumed in a period. Every workspace is its own
 * D1 database, so usage is attributable by construction; this reads each one with two grouped
 * queries bounded by the period. Pooled spend (the admin's shared keys, which the allowance
 * guards) is kept apart from spend on a member's own keys.
 */

const MICROS_PER_USD = 1_000_000;
const COST = "COALESCE(confirmed_cost_usd_micros, provider_reported_cost_usd_micros, estimated_cost_usd_micros, 0)";

export interface UserConsumptionRow {
  email: string;
  displayName: string | null;
  role: "admin" | "member";
  workspaceId: string;
  disabled: boolean;
  /** Monthly allowance on the shared keys; null for admins. */
  allowanceUsd: number | null;
  pooledSpendUsd: number;
  ownKeySpendUsd: number;
  calls: number;
  failedCalls: number;
  tokens: number;
  aiTasks: number;
  tasksWithFallback: number;
  /** Set when the workspace database could not be read; numbers are then zero, not real. */
  error?: string;
}

export type ConsumptionSort = "spend" | "calls" | "failures" | "name";
export const CONSUMPTION_SORTS: readonly ConsumptionSort[] = ["spend", "calls", "failures", "name"];

type UserRecord = { email: string; role: string; workspaceId: string; displayName: string | null; disabledAt: string | null; pooledCapUsd: number | null };
const n = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

async function readWorkspace(db: D1Database, from: string, to: string) {
  const [usage, tasks] = await Promise.all([
    db.prepare(`
      SELECT key_source AS keySource, COUNT(*) AS calls,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(input_tokens + output_tokens + reasoning_tokens) AS tokens,
        SUM(${COST}) AS micros
      FROM usage_events WHERE timestamp >= ? AND timestamp < ? GROUP BY key_source
    `).bind(from, to).all<Record<string, unknown>>(),
    db.prepare(`
      SELECT COUNT(*) AS runs,
        SUM(CASE WHEN (SELECT COUNT(*) FROM ai_task_attempts a WHERE a.task_id = r.task_id) > 1 THEN 1 ELSE 0 END) AS withFallback
      FROM ai_task_runs r WHERE r.created_at >= ? AND r.created_at < ?
    `).bind(from, to).first<Record<string, unknown>>(),
  ]);
  let pooled = 0, own = 0, calls = 0, failed = 0, tokens = 0;
  for (const row of usage.results ?? []) {
    const micros = n(row.micros);
    if (row.keySource === "pooled") pooled += micros; else own += micros;
    calls += n(row.calls);
    failed += n(row.failed);
    tokens += n(row.tokens);
  }
  return { pooled, own, calls, failed, tokens, runs: n(tasks?.runs), withFallback: n(tasks?.withFallback) };
}

export async function getUserConsumption(
  admin: Workspace,
  env: WorkspaceEnv,
  period: { start: Date; endExclusive: Date },
  sort: ConsumptionSort = "spend",
): Promise<UserConsumptionRow[]> {
  const from = period.start.toISOString();
  const to = period.endExclusive.toISOString();
  const users = (await admin.db.prepare(
    "SELECT email, role, workspace_id AS workspaceId, display_name AS displayName, disabled_at AS disabledAt, pooled_cap_usd AS pooledCapUsd FROM app_users ORDER BY role, created_at",
  ).all<UserRecord>()).results ?? [];
  // A workspace shared by several emails is read once.
  const cache = new Map<string, Promise<Awaited<ReturnType<typeof readWorkspace>>>>();
  const rows = await Promise.all(users.map(async (user): Promise<UserConsumptionRow> => {
    const isAdmin = user.role === "admin";
    const base = {
      email: user.email,
      displayName: user.displayName,
      role: isAdmin ? "admin" as const : "member" as const,
      workspaceId: isAdmin ? "admin" : user.workspaceId,
      disabled: user.disabledAt != null,
      allowanceUsd: isAdmin ? null : Number.isFinite(Number(user.pooledCapUsd)) ? Number(user.pooledCapUsd) : null,
    };
    const empty = { pooledSpendUsd: 0, ownKeySpendUsd: 0, calls: 0, failedCalls: 0, tokens: 0, aiTasks: 0, tasksWithFallback: 0 };
    try {
      const db = isAdmin ? env.DB : (env[bindingNameFor(user.workspaceId)] as D1Database | undefined);
      if (!db || typeof db.prepare !== "function") return { ...base, ...empty, error: "No database is bound for this workspace." };
      let pending = cache.get(base.workspaceId);
      if (!pending) { pending = readWorkspace(db, from, to); cache.set(base.workspaceId, pending); }
      const data = await pending;
      return {
        ...base,
        pooledSpendUsd: data.pooled / MICROS_PER_USD,
        ownKeySpendUsd: data.own / MICROS_PER_USD,
        calls: data.calls, failedCalls: data.failed, tokens: data.tokens,
        aiTasks: data.runs, tasksWithFallback: data.withFallback,
      };
    } catch (error) {
      return { ...base, ...empty, error: error instanceof Error ? error.message.slice(0, 120) : "Could not read this workspace." };
    }
  }));
  const spend = (row: UserConsumptionRow) => row.pooledSpendUsd + row.ownKeySpendUsd;
  const order: Record<ConsumptionSort, (a: UserConsumptionRow, b: UserConsumptionRow) => number> = {
    spend: (a, b) => spend(b) - spend(a),
    calls: (a, b) => b.calls - a.calls,
    failures: (a, b) => b.failedCalls - a.failedCalls,
    name: (a, b) => a.email.localeCompare(b.email),
  };
  return rows.sort(order[sort]);
}

const csvCell = (value: string | number | null) => {
  const text = value == null ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export function consumptionCsv(rows: UserConsumptionRow[]) {
  const header = ["email", "name", "role", "workspace", "disabled", "allowance_usd", "pooled_spend_usd", "own_key_spend_usd", "calls", "failed_calls", "tokens", "ai_tasks", "tasks_with_fallback", "read_error"];
  const lines = rows.map((r) => [r.email, r.displayName, r.role, r.workspaceId, r.disabled ? "yes" : "no", r.allowanceUsd, r.pooledSpendUsd.toFixed(6), r.ownKeySpendUsd.toFixed(6), r.calls, r.failedCalls, r.tokens, r.aiTasks, r.tasksWithFallback, r.error ?? ""].map(csvCell).join(","));
  return `${[header.join(","), ...lines].join("\n")}\n`;
}
