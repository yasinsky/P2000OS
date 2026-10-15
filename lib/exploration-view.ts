import { SCOPE_PARAM } from "./scope";

export const EXPLORATION_TABS = ["statements", "evidence", "email"] as const;
export type ExplorationTab = (typeof EXPLORATION_TABS)[number];

export type ExplorationQuery = {
  tab: ExplorationTab;
  persona?: string;
  q?: string;
  category?: string;
  showArchived?: boolean;
  status?: string;
  minConfidence?: string;
  note?: boolean;
  scope?: string;
};

export function explorationHref(query: ExplorationQuery): string {
  const params = new URLSearchParams({ tab: query.tab });
  if (query.q) params.set("q", query.q);
  if (query.category) params.set("category", query.category);
  if (query.showArchived) params.set("showArchived", "1");
  if (query.status) params.set("status", query.status);
  if (query.minConfidence) params.set("minConfidence", query.minConfidence);
  if (query.note) params.set("note", "1");
  if (query.scope) params.set(SCOPE_PARAM, query.scope);
  if (query.persona) params.set("persona", query.persona);
  return `/exploration?${params.toString()}`;
}

/** Groups rows by company, companies sorted by name; row order within a group is kept. */
export function groupByCompany<T extends { companyId: string; companyName: string }>(rows: T[]) {
  const groups = new Map<string, { companyId: string; companyName: string; rows: T[] }>();
  for (const row of rows) {
    const group = groups.get(row.companyId) ?? { companyId: row.companyId, companyName: row.companyName, rows: [] };
    group.rows.push(row);
    groups.set(row.companyId, group);
  }
  return [...groups.values()].sort((left, right) => left.companyName.localeCompare(right.companyName));
}

/** Clamp a minimum-confidence query value to 0–1; anything unusable means "no filter". */
export function parseMinConfidence(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : undefined;
}
