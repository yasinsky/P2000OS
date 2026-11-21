// Pure helpers for the Dashboards views (no I/O, unit-tested).

export const DASHBOARD_VIEWS = ["spend", "routing", "operations", "policy", "users", "mine"] as const;
export type DashboardView = (typeof DASHBOARD_VIEWS)[number];

/**
 * Tabs a person may open, in order. Routing (models, quotas) and per-user views are admin only;
 * members start on their own usage and the admin sees it last.
 */
export function availableDashboardViews(admin: boolean): DashboardView[] {
  const shared = DASHBOARD_VIEWS.filter((id) => id !== "mine" && (admin || (id !== "users" && id !== "routing")));
  return admin ? [...shared, "mine"] : ["mine", ...shared];
}

export const SETTINGS_TABS = ["budgets", "models", "keys", "intake", "slack", "users"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export function resolveView<T extends string>(allowed: readonly T[], value: string | string[] | undefined): T {
  const requested = Array.isArray(value) ? value[0] : value;
  return allowed.find((item) => item === requested) ?? allowed[0];
}

export function formatUsd(value: number | null | undefined): string {
  if (value == null) return "–";
  return `$${Math.abs(value) < 0.01 && value !== 0 ? value.toFixed(4) : value.toFixed(2)}`;
}

export function formatMicros(micros: number | null | undefined): string {
  return micros == null ? "–" : formatUsd(micros / 1_000_000);
}

export function formatPercent(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)}%` : "–";
}

export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return "–";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

/** Width (0–100) of a bar relative to the largest value; zero stays zero. */
export function barPercent(value: number, max: number): number {
  return max > 0 && value > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
}
