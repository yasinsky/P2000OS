// Global company scope for the rail views. Lives in the URL (?scope=) so
// server components can filter by it and a view can be shared as-is.
//   (absent) | "all"  every company
//   "others"          every company except the self company
//   "id1,id2"         an explicit set
//   "none"            an empty legacy selection, never an unrestricted view

export type ScopeCompany = { id: string; name: string; self?: boolean; category?: string; status?: string };
export type Scope = { mode: "all" | "others" | "custom"; ids: string[] };

export const SCOPE_PARAM = "scope";
export const DEFAULT_SCOPE: Scope = { mode: "all", ids: [] };

export function parseScope(value: string | null | undefined): Scope {
  const raw = value?.trim();
  if (!raw || raw === "all") return DEFAULT_SCOPE;
  if (raw === "none") return { mode: "custom", ids: [] };
  if (raw === "others") return { mode: "others", ids: [] };
  const ids = [...new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))];
  return ids.length ? { mode: "custom", ids } : DEFAULT_SCOPE;
}

/** Returns null for the default scope so the param can be omitted. */
export function serializeScope(scope: Scope): string | null {
  if (scope.mode === "others") return "others";
  if (scope.mode === "custom") return scope.ids.length ? scope.ids.join(",") : "none";
  return null;
}

export function scopeIds(scope: Scope, companies: ScopeCompany[]): string[] {
  if (scope.mode === "custom") {
    const known = new Set(companies.map((company) => company.id));
    return scope.ids.filter((id) => known.has(id));
  }
  if (scope.mode === "others") return companies.filter((company) => !company.self && company.category !== "industry_governance" && company.status !== "archived").map((company) => company.id);
  return companies.map((company) => company.id);
}

export function matchScope(scope: Scope, companyId: string, companies: ScopeCompany[]): boolean {
  return scopeIds(scope, companies).includes(companyId);
}

export function scopedCompanyIds(value: string | null | undefined, companies: ScopeCompany[]): string[] | undefined {
  const scope = parseScope(value);
  return scope.mode === "all" ? undefined : scopeIds(scope, companies);
}

/** Regulatory context is independent of competitor selection, never an applicability assertion. */
export function knowledgeCompanyIds(value: string | null | undefined, companies: ScopeCompany[], includeMarketContext = true): string[] {
  const selected = new Set(scopeIds(parseScope(value), companies));
  return companies.filter((company) => company.category === "industry_governance" ? includeMarketContext : selected.has(company.id)).map((company) => company.id);
}

export function includesMarketContext(value: string | string[] | null | undefined): boolean {
  return (Array.isArray(value) ? value[0] : value) !== "0";
}

export function canonicalScope(scope: Scope, companies: ScopeCompany[]): Scope {
  return scope.mode === "others" ? { mode: "custom", ids: scopeIds(scope, companies) } : scope;
}

export function toScopeCompany(company: { id: string; name: string; isSelf: boolean; category: string; status: string }): ScopeCompany {
  return { id: company.id, name: company.name, self: company.isSelf, category: company.category, status: company.status };
}

export function companyScopeApplies(pathname: string, tab: string | null): boolean {
  if (pathname === "/dataset") return tab !== "personas" && tab !== "regulators";
  return pathname === "/exploration" || pathname === "/context" || /^\/competitive-intelligence\/(companies|evidence|insights|briefs)\/[^/]+(?:\/briefing)?\/?$/.test(pathname);
}

/** Toggle one company; emptying a custom set falls back to "all". */
export function toggleCompany(scope: Scope, companyId: string, companies: ScopeCompany[]): Scope {
  const current = scope.mode === "all" ? [] : scopeIds(scope, companies);
  const next = current.includes(companyId) ? current.filter((id) => id !== companyId) : [...current, companyId];
  const known = new Set(companies.map((company) => company.id));
  const ids = next.filter((id) => known.has(id));
  return ids.length ? { mode: "custom", ids } : DEFAULT_SCOPE;
}

export function scopeLabel(scope: Scope, companies: ScopeCompany[]): string {
  if (scope.mode === "all") return "All companies";
  const names = scopeIds(scope, companies).map((id) => companies.find((company) => company.id === id)?.name).filter(Boolean);
  return names.length > 2 ? `${names.length} companies` : names.join(", ") || "No matching companies";
}

// Stable per-company dot colour (wireframe palette) so a company looks the
// same on every view without storing a colour.
const PALETTE = ["#4f46e5", "#0891b2", "#d97706", "#16a34a", "#db2777", "#7c3aed", "#0d9488", "#dc2626"];

export function companyColor(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}
