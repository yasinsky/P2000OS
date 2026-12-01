/**
 * One list of what waits for a person's decision, grouped by kind. Each group says what its count
 * counts (sets, names, files) because they are different units and must never be added together.
 * A group whose read failed has a null count and shows "unavailable", never zero. Pure.
 */

export type PendingDecisionKind = "company_review" | "partners" | "regulation_names" | "documentation" | "personas" | "captured_files" | "discovery";

export interface PendingDecisionGroup {
  kind: PendingDecisionKind;
  label: string;
  /** What the count counts, e.g. "sets". */
  unit: string;
  /** null = the read failed; undefined = this kind is not counted here, only linked. */
  count: number | null | undefined;
  href: string;
  /** Per-company destinations when the group spans companies. */
  items: Array<{ label: string; count: number; href: string }>;
}

export interface PendingDecisionInput {
  reviewSets: Array<{ companyId: string | null; companyName: string | null; href: string }> | null;
  partners: Array<{ companyId: string; companyName: string; count: number }> | null;
  /** Undecided regulation names; null = read failed; omitted = not counted here. */
  regulationNames?: number | null;
  /** Captured emails not yet imported or dismissed; same convention. */
  capturedEmails?: number | null;
  /** Content discovery workstreams waiting on a person, per company; same convention. */
  discovery?: Array<{ companyId: string; companyName: string; count: number }> | null;
}

export function pendingDecisionGroups(input: PendingDecisionInput): PendingDecisionGroup[] {
  const sets = new Map<string, { label: string; count: number; href: string }>();
  for (const set of input.reviewSets ?? []) {
    const key = set.companyId ?? set.href;
    const previous = sets.get(key);
    sets.set(key, { label: set.companyName ?? "Market dossier review", count: (previous?.count ?? 0) + 1, href: previous?.href ?? set.href });
  }
  const partnerItems = (input.partners ?? []).map((row) => ({
    label: row.companyName,
    count: row.count,
    href: `/competitive-intelligence/companies/${encodeURIComponent(row.companyId)}#company-partners`,
  }));
  return [
    {
      kind: "company_review", label: "Company proposals", unit: "sets",
      count: input.reviewSets === null ? null : input.reviewSets.length,
      href: "/competitive-intelligence/issues?category=review#review-sets", items: [...sets.values()],
    },
    {
      kind: "partners", label: "Partner names", unit: "names",
      count: input.partners === null ? null : partnerItems.reduce((sum, item) => sum + item.count, 0),
      href: partnerItems.length === 1 ? partnerItems[0]!.href : "/competitive-intelligence/issues?category=review#pending-partners", items: partnerItems,
    },
    { kind: "regulation_names", label: "Regulation names", unit: "names", count: input.regulationNames, href: "/dataset?tab=regulators", items: [] },
    { kind: "documentation", label: "Documentation approvals", unit: "approvals", count: undefined, href: "/dataset?tab=companies", items: [] },
    { kind: "personas", label: "Persona proposals", unit: "proposals", count: undefined, href: "/personas", items: [] },
    {
      kind: "discovery", label: "Content discovery", unit: "workstreams",
      count: input.discovery === undefined ? undefined : input.discovery === null ? null : input.discovery.reduce((sum, row) => sum + row.count, 0),
      href: "/competitive-intelligence/issues?category=review#discovery",
      items: (input.discovery ?? []).map((row) => ({ label: row.companyName, count: row.count, href: `/competitive-intelligence/companies/${encodeURIComponent(row.companyId)}#content-discovery` })),
    },
    { kind: "captured_files", label: "Captured emails", unit: "emails", count: input.capturedEmails, href: "/dataset?tab=files#captured-emails", items: [] },
  ];
}

/** True when anything counted here is waiting. */
export function hasPendingDecisions(groups: PendingDecisionGroup[]): boolean {
  return groups.some((group) => typeof group.count === "number" && group.count > 0);
}

/** "1 name", "2 names": the unit is stored in the plural. */
export function countWithUnit(count: number, unit: string) {
  return `${count} ${count === 1 && unit.endsWith("s") ? unit.slice(0, -1) : unit}`;
}
