import { SCOPE_PARAM, parseScope, scopeIds, type ScopeCompany } from "./scope";

export const DATASET_TABS = ["files", "companies", "sources", "personas", "regulators"] as const;
export type DatasetTab = (typeof DATASET_TABS)[number];

export type DatasetQuery = {
  tab: DatasetTab;
  category: "competitor" | "industry_governance";
  showArchived: boolean;
  attention: boolean;
  scope?: string;
  /** Sources tab only: the configured-source list (default) or the coverage grid. */
  view?: "list" | "coverage";
};

export function datasetHref(query: Partial<DatasetQuery> & { tab: DatasetTab }): string {
  const params = new URLSearchParams({ tab: query.tab });
  if (query.category === "industry_governance") params.set("category", "industry_governance");
  if (query.showArchived) params.set("showArchived", "1");
  if (query.attention) params.set("attention", "1");
  if (query.view === "coverage" && query.tab === "sources") params.set("view", "coverage");
  if (query.scope) params.set(SCOPE_PARAM, query.scope);
  return `/dataset?${params.toString()}`;
}

/** Keeps rows whose company is in the URL scope; "all" keeps everything, including archived companies. */
export function filterByScope<T>(rows: T[], companyId: (row: T) => string, scopeParam: string | undefined, companies: ScopeCompany[]): T[] {
  const scope = parseScope(scopeParam);
  if (scope.mode === "all") return rows;
  const allowed = new Set(scopeIds(scope, companies));
  return rows.filter((row) => allowed.has(companyId(row)));
}
