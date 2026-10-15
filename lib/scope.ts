// Global company scope for the rail views. Lives in the URL (?scope=) so
// server components can filter by it and a view can be shared as-is.
//   (absent) | "all"  every company
//   "others"          every company except the self company
//   "id1,id2"         an explicit set

export type ScopeCompany = { id: string; name: string; self?: boolean };
export type Scope = { mode: "all" | "others" | "custom"; ids: string[] };

export const SCOPE_PARAM = "scope";
export const DEFAULT_SCOPE: Scope = { mode: "all", ids: [] };

export function parseScope(value: string | null | undefined): Scope {
  const raw = value?.trim();
  if (!raw || raw === "all") return DEFAULT_SCOPE;
  if (raw === "others") return { mode: "others", ids: [] };
  const ids = [...new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))];
  return ids.length ? { mode: "custom", ids } : DEFAULT_SCOPE;
}

/** Returns null for the default scope so the param can be omitted. */
export function serializeScope(scope: Scope): string | null {
  if (scope.mode === "others") return "others";
  if (scope.mode === "custom" && scope.ids.length) return scope.ids.join(",");
  return null;
}

export function scopeIds(scope: Scope, companies: ScopeCompany[]): string[] {
  if (scope.mode === "custom") {
    const known = new Set(companies.map((company) => company.id));
    return scope.ids.filter((id) => known.has(id));
  }
  if (scope.mode === "others") return companies.filter((company) => !company.self).map((company) => company.id);
  return companies.map((company) => company.id);
}

export function matchScope(scope: Scope, companyId: string, companies: ScopeCompany[]): boolean {
  return scopeIds(scope, companies).includes(companyId);
}

/** Toggle one company; emptying a custom set falls back to "all". */
export function toggleCompany(scope: Scope, companyId: string, companies: ScopeCompany[]): Scope {
  const current = scope.mode === "custom" ? scope.ids : [];
  const next = current.includes(companyId) ? current.filter((id) => id !== companyId) : [...current, companyId];
  const known = new Set(companies.map((company) => company.id));
  const ids = next.filter((id) => known.has(id));
  return ids.length ? { mode: "custom", ids } : DEFAULT_SCOPE;
}

export function scopeLabel(scope: Scope, companies: ScopeCompany[]): string {
  if (scope.mode === "all") return "All companies";
  if (scope.mode === "others") return "Competitors only";
  const names = scopeIds(scope, companies).map((id) => companies.find((company) => company.id === id)?.name).filter(Boolean);
  return names.length > 2 ? `${names.length} companies` : names.join(", ") || "All companies";
}

// Stable per-company dot colour (wireframe palette) so a company looks the
// same on every view without storing a colour.
const PALETTE = ["#4f46e5", "#0891b2", "#d97706", "#16a34a", "#db2777", "#7c3aed", "#0d9488", "#dc2626"];

export function companyColor(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}
