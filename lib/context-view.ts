import { SCOPE_PARAM } from "./scope";

export const CONTEXT_TABS = ["insights", "matrix", "timeline", "journey", "briefs"] as const;
export type ContextTab = (typeof CONTEXT_TABS)[number];

export function contextHref(query: { tab: ContextTab; q?: string; showArchived?: boolean; scope?: string; persona?: string }): string {
  const params = new URLSearchParams({ tab: query.tab });
  if (query.q) params.set("q", query.q);
  if (query.showArchived) params.set("showArchived", "1");
  if (query.scope) params.set(SCOPE_PARAM, query.scope);
  if (query.persona) params.set("persona", query.persona);
  return `/context?${params.toString()}`;
}

export type MatrixColumn = { id: string; name: string; isSelf: boolean };
export type MatrixRow = { slug: string; label: string; cells: number[] };
export type Matrix = { columns: MatrixColumn[]; rows: MatrixRow[] };

type MatrixCompany = MatrixColumn & { evidenceCategoryCounts: Partial<Record<string, number>> };

/**
 * Evidence items per theme and company. Counts, not scores: nothing here is inferred.
 * The self company is always a column (the reference) even when the scope excludes it;
 * themes nobody has evidence for are left out.
 */
export function buildMatrix(companies: MatrixCompany[], themes: readonly (readonly [string, string])[], inScope: (id: string) => boolean): Matrix {
  const columns = companies.filter((company) => company.isSelf || inScope(company.id));
  columns.sort((left, right) => Number(right.isSelf) - Number(left.isSelf) || left.name.localeCompare(right.name));
  const rows = themes
    .map(([slug, label]) => ({ slug, label, cells: columns.map((column) => column.evidenceCategoryCounts[slug] ?? 0) }))
    .filter((row) => row.cells.some((count) => count > 0));
  return { columns: columns.map(({ id, name, isSelf }) => ({ id, name, isSelf })), rows };
}

/** 0 = none, 1 = 1–2, 2 = 3–5, 3 = 6 or more evidence items. */
export function heatLevel(count: number): 0 | 1 | 2 | 3 {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  return 3;
}

export type TimelineItem = { id: string; companyId: string; companyName: string; title: string; date: string; categories: string[] };

/** Newest first, grouped by calendar month ("2026-09"). */
export function groupTimelineByMonth(items: TimelineItem[]): { month: string; items: TimelineItem[] }[] {
  const sorted = [...items].sort((left, right) => right.date.localeCompare(left.date));
  const groups: { month: string; items: TimelineItem[] }[] = [];
  for (const item of sorted) {
    const month = item.date.slice(0, 7);
    const last = groups.at(-1);
    if (last?.month === month) last.items.push(item);
    else groups.push({ month, items: [item] });
  }
  return groups;
}

export function monthLabel(month: string): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? month : new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}
