import { SCOPE_PARAM } from "./scope";

export const EXPLORATION_TABS = ["statements", "evidence", "signals"] as const;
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
  marketContext?: boolean;
  evidence?: string;
  /** Signals tab filters. */
  company?: string;
  claimType?: string;
  stage?: string;
  /** "role" or "role:CFO": a relation type, optionally with a value. */
  relation?: string;
  /** Market filter, comma-separated market ids, "global" or "unknown". */
  geo?: string;
  /** Signals linked to one product, partner or regulation, as "kind:id". */
  linked?: string;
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
  if (query.marketContext === false) params.set("market", "0");
  if (query.evidence) params.set("evidence", query.evidence);
  if (query.persona) params.set("persona", query.persona);
  if (query.company) params.set("company", query.company);
  if (query.claimType) params.set("claimType", query.claimType);
  if (query.stage) params.set("stage", query.stage);
  if (query.relation) params.set("relation", query.relation);
  if (query.geo) params.set("geo", query.geo);
  if (query.linked) params.set("linked", query.linked);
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

/** "partner:abc" names one linked entity; anything else means no filter. */
export function parseLinkedEntity(value: string | undefined): { entityKind?: string; entityId?: string } {
  const [kind, ...rest] = (value ?? "").split(":");
  const id = rest.join(":").trim();
  return kind && id ? { entityKind: kind, entityId: id } : {};
}

/** Signals-tab filters from the query string; anything unusable means "no filter". */
export function parseSignalFilters(params: Record<string, string | undefined>) {
  const claimType = Number(params.claimType);
  const [relationType, ...rest] = (params.relation ?? "").split(":");
  return {
    companyId: params.company || undefined,
    claimType: [1, 2, 3, 4].includes(claimType) ? claimType : undefined,
    stage: params.stage || undefined,
    relationType: relationType || undefined,
    relationValue: rest.join(":").trim() || undefined,
    ...parseLinkedEntity(params.linked),
  };
}

export const ASSISTANT_VIEWS = ["chat", "regulators", "questions", "frameworks"] as const;
export type AssistantView = (typeof ASSISTANT_VIEWS)[number];

/**
 * The gap check moved to Dataset, Sources, Coverage, where it sits next to the source-class grid it overlaps.
 * An old link or bookmark to the Ask view of gaps goes there, keeping the company scope.
 */
export function retiredViewRedirect(params: { view?: string; scope?: string }): string | null {
  if (params.view !== "gaps") return null;
  const query = new URLSearchParams({ tab: "sources", view: "coverage" });
  if (params.scope) query.set("scope", params.scope);
  return `/dataset?${query}`;
}

export const SIGNALS_PAGE_SIZE = 50;
/** Most signals read to refine by market before paging; beyond it the result says so. */
export const SIGNALS_REFINE_CAP = 1000;

export type SignalFilterKey = "company" | "claimType" | "stage" | "relation" | "geo" | "evidence" | "signal" | "linked";

/** The filters currently narrowing Signals, each with a label for a removable chip. */
export function signalFilterChips(input: {
  companyName?: string | null; claimType?: number; stageLabel?: string | null; relation?: string | null;
  relationLabel?: string | null; geoLabel?: string | null; evidenceTitle?: string | null; signalId?: string | null; linkedLabel?: string | null;
}): Array<{ key: SignalFilterKey; label: string }> {
  const chips: Array<{ key: SignalFilterKey; label: string }> = [];
  if (input.companyName) chips.push({ key: "company", label: `Organisation: ${input.companyName}` });
  if (input.claimType) chips.push({ key: "claimType", label: `Claim type ${input.claimType}` });
  if (input.stageLabel) chips.push({ key: "stage", label: `Stage: ${input.stageLabel}` });
  if (input.relation) chips.push({ key: "relation", label: input.relationLabel ?? `Relation: ${input.relation}` });
  if (input.geoLabel) chips.push({ key: "geo", label: `Market: ${input.geoLabel}` });
  if (input.evidenceTitle) chips.push({ key: "evidence", label: `Evidence: ${input.evidenceTitle}` });
  if (input.linkedLabel) chips.push({ key: "linked", label: input.linkedLabel });
  if (input.signalId) chips.push({ key: "signal", label: "One signal" });
  return chips;
}

/** An exact relation value such as "role:CFO" is not one of the relation types, so the select needs an option for it. */
export function exactRelationOption(relation: string | undefined, typeLabel: (type: string) => string | undefined): { value: string; label: string } | null {
  if (!relation || !relation.includes(":")) return null;
  const [type, ...rest] = relation.split(":");
  const value = rest.join(":").trim();
  if (!type || !value) return null;
  return { value: relation, label: `${typeLabel(type) ?? type}: ${value}` };
}

/** Why a Signals list is empty: nothing accepted yet, or something narrowed it (filters, a scope, a single-signal link). */
export function signalsEmptyKind(narrowed: boolean): "none_yet" | "no_match" {
  return narrowed ? "no_match" : "none_yet";
}
