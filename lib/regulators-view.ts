import { SCOPE_PARAM } from "./scope";
import { findMarketMentions, isWithin, marketLabel, resolveMarketName } from "./competitive-intelligence/markets";
import type { CiGovernanceUpdate, CiImpact, CiReviewStatus } from "./competitive-intelligence/types";

export function regulatorExamplePrompts(name: string) {
  return [
    `What did ${name} say and do in the past 6 months that affects Swedish companies?`,
    `Which consultations or deadlines from ${name} are coming up?`,
    `What changed in ${name}'s standards or guidance recently?`,
  ];
}

export type RegulatorFilters = {
  status?: CiReviewStatus;
  impact?: CiImpact | "unset";
  compliance?: string;
  jurisdiction?: string;
  /** A market id (matches it and everything inside it) or "unknown" (jurisdiction not recognised). */
  geo?: string;
  regulator?: string;
  update?: string;
  showArchived?: boolean;
  scope?: string;
};

export function regulatorsHref(filters: RegulatorFilters): string {
  const params = new URLSearchParams({ tab: "regulators" });
  if (filters.regulator) params.set("regulator", filters.regulator);
  if (filters.status) params.set("status", filters.status);
  if (filters.impact) params.set("impact", filters.impact);
  if (filters.compliance) params.set("compliance", filters.compliance);
  if (filters.jurisdiction) params.set("jurisdiction", filters.jurisdiction);
  if (filters.geo) params.set("geo", filters.geo);
  if (filters.showArchived) params.set("showArchived", "1");
  if (filters.update) params.set("update", filters.update);
  if (filters.scope) params.set(SCOPE_PARAM, filters.scope);
  const query = params.toString();
  return `/dataset?${query}`;
}

export function legacyRegulatorsHref(params: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams({ tab: "regulators" });
  for (const key of ["regulator", "status", "impact", "compliance", "jurisdiction", "geo", "showArchived", "update", SCOPE_PARAM]) {
    const value = params[key];
    const item = Array.isArray(value) ? value[0] : value;
    if (item) query.set(key, item);
  }
  return `/dataset?${query}`;
}

/** Archived updates are hidden unless asked for or explicitly filtered to. */
export function filterUpdates(updates: CiGovernanceUpdate[], filters: RegulatorFilters): CiGovernanceUpdate[] {
  return updates.filter((item) => {
    if (filters.regulator && item.companyId !== filters.regulator) return false;
    if (filters.status ? item.reviewStatus !== filters.status : item.reviewStatus === "archived" && !filters.showArchived) return false;
    if (filters.impact === "unset" ? item.impact !== null : filters.impact && item.impact !== filters.impact) return false;
    if (filters.compliance && item.complianceType !== filters.compliance) return false;
    if (filters.jurisdiction && item.jurisdiction !== filters.jurisdiction) return false;
    if (filters.geo) {
      const market = updateMarket(item);
      if (filters.geo === "unknown" ? market !== null : !market || !isWithin(market, filters.geo)) return false;
    }
    return true;
  });
}

/** Per regulator: how many updates are still New (the "n new" badge). */
export function newCountsByRegulator(updates: CiGovernanceUpdate[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of updates) if (item.reviewStatus === "new") counts.set(item.companyId, (counts.get(item.companyId) ?? 0) + 1);
  return counts;
}

/**
 * The market a free-text jurisdiction names ("Sweden", "EU", "Deutschland"), or null when it
 * is empty or not recognised. Only a reading of the regulator's own label, never a guess.
 */
export function updateMarket(item: { jurisdiction: string | null }): string | null {
  const text = item.jurisdiction?.trim();
  if (!text) return null;
  return resolveMarketName(text) ?? findMarketMentions(text)[0]?.marketId ?? null;
}

/** Markets present among the updates, plus "unknown" when some jurisdictions are blank or unrecognised. */
export function distinctMarkets(updates: CiGovernanceUpdate[]): Array<{ id: string; label: string }> {
  const ids = new Set<string>();
  let unknown = false;
  for (const item of updates) {
    const market = updateMarket(item);
    if (market) ids.add(market); else unknown = true;
  }
  const known = [...ids].map((id) => ({ id, label: marketLabel(id) })).sort((a, b) => a.label.localeCompare(b.label));
  return unknown ? [...known, { id: "unknown", label: "Not identified" }] : known;
}

export function distinctJurisdictions(updates: CiGovernanceUpdate[]): string[] {
  return [...new Set(updates.map((item) => item.jurisdiction).filter((value): value is string => Boolean(value)))].sort((left, right) => left.localeCompare(right));
}

const impactRank: Record<string, number> = { high: 0, medium: 1, low: 2 };

/** New first, then by impact (unset last), then newest. Stable for equal keys. */
export function sortUpdates(updates: CiGovernanceUpdate[]): CiGovernanceUpdate[] {
  const date = (item: CiGovernanceUpdate) => item.publishedAt ?? item.retrievedAt;
  return [...updates].sort((left, right) =>
    Number(right.reviewStatus === "new") - Number(left.reviewStatus === "new")
    || (impactRank[left.impact ?? ""] ?? 3) - (impactRank[right.impact ?? ""] ?? 3)
    || date(right).localeCompare(date(left)));
}
