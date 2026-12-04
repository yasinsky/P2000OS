import { claimStrength } from "./context-manual";
import { SCOPE_PARAM } from "./scope";

/** Context tabs. The overview is the default and is left out of the URL; other views add theirs here. */
export const CONTEXT_TABS = ["overview", "changes", "dossiers"] as const;
export type ContextTab = (typeof CONTEXT_TABS)[number];

/** Legacy ?tab= values from before the tab strip: insights now live on the overview, briefs next to dossiers. */
export function resolveContextTab(value: string | string[] | undefined): ContextTab {
  const tab = Array.isArray(value) ? value[0] : value;
  if (tab === "briefs") return "dossiers";
  return (CONTEXT_TABS as readonly string[]).includes(tab ?? "") ? tab as ContextTab : "overview";
}

export function contextHref(query: { tab?: string; scope?: string; persona?: string; showArchived?: boolean }): string {
  const params = new URLSearchParams();
  if (query.tab && query.tab !== "overview") params.set("tab", query.tab);
  if (query.showArchived) params.set("showArchived", "1");
  if (query.scope) params.set(SCOPE_PARAM, query.scope);
  if (query.persona) params.set("persona", query.persona);
  const text = params.toString();
  return text ? `/context?${text}` : "/context";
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

/** Shading level for an evidence count; the same rule as claim strength (see context-manual). */
export const heatLevel = claimStrength;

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
