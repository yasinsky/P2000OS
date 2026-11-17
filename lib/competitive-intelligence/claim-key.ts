import { blockIdFor } from "./page-structure";

/**
 * Claim identity for events (page-understanding plan, phase 6).
 *
 * "Same type on the same day" is a poor identity: two features announced together collapse
 * into one, while the same release reported a day later by another page does not collapse
 * at all. A claim is the type plus the significant words of its description, and two claims
 * are the same when they share most of those words and their dates are close.
 *
 * Labels for a new candidate against what is already stored:
 *   new     no similar claim
 *   repeat  a similar claim at (nearly) the same time: drop it
 *   update  a similar claim that moved or was restated well apart in time: keep, linked
 */

const STOPWORDS = new Set((
  "a an and are as at be been by for from has have had in into is it its of on or that the their this to was were will with " +
  "new announced announces announce announcing launched launches launch introduced introduces introducing today now also more " +
  "company inc ltd gmbh llc corp"
).split(" "));

export function claimTokens(description: string): string[] {
  const words = description.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}.]+/u)
    .map((word) => word.replace(/^\.+|\.+$/g, ""))
    .filter((word) => (word.length > 1 || /\d/.test(word)) && !STOPWORDS.has(word))
    .map((word) => (word.length > 3 && /[^sui]s$/.test(word) && !/as$/.test(word) ? word.slice(0, -1) : word));
  return [...new Set(words)].sort();
}

/** Stable identity for an exact restatement: type plus the sorted significant words. */
export function claimKey(eventType: string, description: string) {
  return `${eventType}:${blockIdFor(claimTokens(description).join(" "))}`;
}

/** Share of the smaller claim's words found in the other, with at least two words in common. */
export function claimSimilarity(a: string[], b: string[]) {
  if (!a.length || !b.length) return 0;
  const other = new Set(b);
  const shared = a.filter((word) => other.has(word)).length;
  if (shared < 2 && !(a.length === 1 && b.length === 1 && shared === 1)) return 0;
  return shared / Math.min(a.length, b.length);
}

export const CLAIM_SIMILARITY = 0.7;
export const SAME_DATE_SIMILARITY = 0.5;
/** Dates this close describe the same occurrence. */
export const SAME_OCCURRENCE_DAYS = 3;
/** Beyond this a similar claim is a separate occurrence, not a restatement or a move. */
export const UPDATE_WINDOW_DAYS = 90;

interface DatedClaim {
  eventType: string;
  eventDate: string;
  datePrecision: string;
  description: string;
}

const DAY = 86_400_000;

function range(date: string, precision: string): [number, number] {
  if (precision === "month") {
    const start = Date.parse(`${date.slice(0, 7)}-01T00:00:00Z`);
    const next = new Date(start);
    next.setUTCMonth(next.getUTCMonth() + 1);
    return [start, next.getTime() - DAY];
  }
  const time = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  return [time, time];
}

/** Days between two dates; zero when a month contains the day. */
export function dateGapDays(a: { eventDate: string; datePrecision: string }, b: { eventDate: string; datePrecision: string }) {
  const [aStart, aEnd] = range(a.eventDate, a.datePrecision);
  const [bStart, bEnd] = range(b.eventDate, b.datePrecision);
  if (aEnd < bStart) return Math.round((bStart - aEnd) / DAY);
  if (bEnd < aStart) return Math.round((aStart - bEnd) / DAY);
  return 0;
}

export type ClaimRelation = { relation: "new" } | { relation: "repeat" | "update"; relatedId: string | null };

/**
 * Compares a candidate with stored claims of the same type. A date that came only from page
 * metadata is a publication date, not an occurrence date, so it can make a repeat but never an update.
 */
export function classifyClaim<T extends DatedClaim & { id?: string }>(
  candidate: DatedClaim & { dateSource?: "excerpt" | "metadata" },
  existing: T[],
): ClaimRelation {
  const tokens = claimTokens(candidate.description);
  let best: { event: T; gap: number; similarity: number } | null = null;
  for (const event of existing) {
    if (event.eventType !== candidate.eventType) continue;
    const gap = dateGapDays(candidate, event);
    if (gap > UPDATE_WINDOW_DAYS) continue;
    const similarity = claimSimilarity(tokens, claimTokens(event.description));
    // On the same occurrence date a looser match is enough: the model rewords the same event between runs.
    if (similarity < (gap <= SAME_OCCURRENCE_DAYS ? SAME_DATE_SIMILARITY : CLAIM_SIMILARITY)) continue;
    if (!best || gap < best.gap || (gap === best.gap && similarity > best.similarity)) best = { event, gap, similarity };
  }
  if (!best) return { relation: "new" };
  if (best.gap <= SAME_OCCURRENCE_DAYS || candidate.dateSource === "metadata") return { relation: "repeat", relatedId: best.event.id ?? null };
  return { relation: "update", relatedId: best.event.id ?? null };
}
