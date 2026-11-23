import { measureCadence, type Cadence } from "./cadence";

/**
 * Publishing rhythm for a whole company, built from the places it publishes in. One quiet page
 * is not a quiet company: a newsroom can go silent while the blog carries on, so the company
 * view is measured over all of its places together and can only be called quiet when every
 * place that has been active lately was actually looked at since its last item.
 * Pure functions over rows read elsewhere.
 */

export interface PublishingRow {
  /** The place: a listing page or a source address. */
  section: string;
  /** The item's own identity, so a listing re-fetched many times counts each item once. */
  item: string;
  date: string;
  /** When the place was last fetched, whatever the item. */
  checkedAt: string | null;
}

export interface SectionCadence {
  section: string;
  items: number;
  checkedAt: string | null;
  cadence: Cadence;
}

export interface CompanyCadence {
  company: Cadence;
  sections: SectionCadence[];
}

/** A place with an item this recent is "active" and decides whether the company can be called quiet. */
const ACTIVE_DAYS = 365;
const DAY_MS = 86_400_000;

const time = (value: string | null) => {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

export function companyCadence(rows: PublishingRow[], now: Date): CompanyCadence {
  const bySection = new Map<string, { items: Map<string, string>; checkedAt: string | null }>();
  for (const row of rows) {
    if (time(row.date) === null) continue;
    const group = bySection.get(row.section) ?? { items: new Map<string, string>(), checkedAt: null };
    group.items.set(`${row.item}|${row.date.slice(0, 10)}`, row.date);
    if (time(row.checkedAt) !== null && (time(group.checkedAt) === null || time(row.checkedAt)! > time(group.checkedAt)!)) group.checkedAt = row.checkedAt;
    bySection.set(row.section, group);
  }
  const sections: SectionCadence[] = [...bySection.entries()].map(([section, group]) => ({
    section, items: group.items.size, checkedAt: group.checkedAt,
    // A place never looked at cannot be called quiet: measure to its own last item.
    cadence: measureCadence([...group.items.values()], now, { checkedAt: group.checkedAt ?? [...group.items.values()].sort().pop() ?? null }),
  })).sort((a, b) => b.cadence.days - a.cadence.days || a.section.localeCompare(b.section));

  // Quiet is only established up to the oldest look at any active place; a place never looked at
  // limits it to that place's own last item.
  const active = sections.filter((section) => section.cadence.daysSinceLast !== null && section.cadence.daysSinceLast < ACTIVE_DAYS);
  const limits = active.map((section) => time(section.checkedAt) ?? time(section.cadence.lastAt));
  const oldestLook = limits.length && limits.every((limit): limit is number => limit !== null) ? Math.min(...limits) : null;
  const allDates = [...bySection.values()].flatMap((group) => [...group.items.values()]);
  const company = measureCadence(allDates, now, { checkedAt: oldestLook === null ? null : new Date(oldestLook).toISOString() });
  // Without any look to measure to, quiet cannot be claimed.
  if (oldestLook === null && company.status === "silent") {
    return { company: { ...company, status: "regular", summary: company.summary.replace(/nothing new for \d+ days when last checked/, "no recent check to compare with") }, sections };
  }
  return { company, sections };
}

/** Whole days since a place was last looked at; null when never. */
export function daysSinceCheck(checkedAt: string | null, now: Date): number | null {
  const at = time(checkedAt);
  return at === null ? null : Math.max(0, Math.floor((now.getTime() - at) / DAY_MS));
}
