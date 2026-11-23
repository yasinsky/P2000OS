import { wordingMateriality } from "../text-diff";

/**
 * Classifies what changed between two versions of a page, from their normalized text. A
 * proofread (a verb ending, a reordered clause) is cosmetic; a changed number, a new name, a
 * negation or a new paragraph is not. Observation only: nothing reads the result yet (migration 0054).
 */

export const PAGE_CHANGE_VERSION = "1.0.0";

export type PageChangeMateriality = "none" | "cosmetic" | "structural" | "substantive";

export interface PageChange {
  materiality: PageChangeMateriality;
  unchanged: number;
  /** Paragraphs rewritten with the same meaning. */
  cosmetic: number;
  /** Paragraphs rewritten with a different meaning (a number, a name, a negation, other words). */
  substantive: number;
  /** Paragraphs with no counterpart in the other version. */
  added: number;
  removed: number;
  /** True when a size cap stopped the comparison; the counts are then a floor, not a total. */
  truncated: boolean;
}

const MAX_UNITS = 2_000;
const MAX_PAIRING = 150;
const MAX_UNIT_CHARS = 1_500;
const MIN_OVERLAP = 0.5;

const unitKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const words = (text: string) => new Set(unitKey(text).replace(/[^\p{L}\p{N}$%]+/gu, " ").split(" ").filter((word) => word.length > 2));

function units(text: string) {
  return text.split(/\n+/).map((line) => line.trim()).filter((line) => line.length > 0);
}

function overlap(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

export function classifyPageChange(previous: string, next: string): PageChange {
  const before = units(previous);
  const after = units(next);
  let truncated = before.length > MAX_UNITS || after.length > MAX_UNITS;
  const oldUnits = before.slice(0, MAX_UNITS);
  const newUnits = after.slice(0, MAX_UNITS);
  // Paragraphs with no verbatim twin in the other version, counted as a multiset.
  const unmatched = (from: string[], against: string[]) => {
    const pool = new Map<string, number>();
    for (const unit of against) pool.set(unitKey(unit), (pool.get(unitKey(unit)) ?? 0) + 1);
    return from.filter((unit) => {
      const left = pool.get(unitKey(unit)) ?? 0;
      if (left > 0) { pool.set(unitKey(unit), left - 1); return false; }
      return true;
    });
  };
  const fresh = unmatched(newUnits, oldUnits);
  const gone = unmatched(oldUnits, newUnits);
  const unchanged = newUnits.length - fresh.length;
  if (fresh.length > MAX_PAIRING || gone.length > MAX_PAIRING) truncated = true;

  const candidates = gone.slice(0, MAX_PAIRING).map((unit) => ({ unit, words: words(unit), taken: false }));
  let cosmetic = 0;
  let substantive = 0;
  let added = Math.max(0, fresh.length - MAX_PAIRING);
  for (const unit of fresh.slice(0, MAX_PAIRING)) {
    const own = words(unit);
    let best: (typeof candidates)[number] | null = null;
    let bestScore = 0;
    for (const candidate of candidates) {
      if (candidate.taken) continue;
      const score = overlap(own, candidate.words);
      if (score > bestScore) { best = candidate; bestScore = score; }
    }
    if (!best || bestScore < MIN_OVERLAP) { added += 1; continue; }
    best.taken = true;
    if (unit.length > MAX_UNIT_CHARS || best.unit.length > MAX_UNIT_CHARS) { substantive += 1; truncated = true; continue; }
    if (wordingMateriality(best.unit, unit).verdict === "changed") substantive += 1;
    else cosmetic += 1;
  }
  const removed = candidates.filter((candidate) => !candidate.taken).length + Math.max(0, gone.length - MAX_PAIRING);
  const materiality: PageChangeMateriality = substantive ? "substantive"
    : added || removed ? "structural"
    : cosmetic ? "cosmetic"
    : "none";
  return { materiality, unchanged, cosmetic, substantive, added, removed, truncated };
}
