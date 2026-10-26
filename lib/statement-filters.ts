export type StatementFilters = { q: string; theme: string; sentiment: string; sources: string[] | null };

export function parseStatementFilters(params: URLSearchParams): StatementFilters {
  const sources = params.get("sources");
  return {
    q: params.get("q") ?? "",
    theme: params.get("theme") || "All",
    sentiment: params.get("sentiment") || "All",
    sources: sources === null ? null : sources.split(",").filter(Boolean),
  };
}

export function selectedSourceIds(selection: string[] | null, eligibleIds: string[]): string[] {
  return selection === null ? eligibleIds : eligibleIds.filter((id) => selection.includes(id));
}

export function statementReturnHref(href: string, filters: StatementFilters): string {
  const url = new URL(href, "https://workspace.invalid");
  for (const [key, value] of [["q", filters.q], ["theme", filters.theme === "All" ? "" : filters.theme], ["sentiment", filters.sentiment === "All" ? "" : filters.sentiment]]) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (filters.sources === null) url.searchParams.delete("sources");
  else url.searchParams.set("sources", filters.sources.join(","));
  return `${url.pathname}?${url.searchParams}`;
}
