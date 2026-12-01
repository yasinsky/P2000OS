import { resolveTimePhrase } from "./relative-time";

/**
 * How far back signal extraction goes. Release notes, news roots and changelogs reach back years; a signal about
 * something older than this is history, not a market move, and is neither read nor queued. A signal with no date is
 * kept: it may be a standing fact.
 */
export const HISTORY_MONTHS = 36;

/** The oldest day that still counts, as YYYY-MM-DD. */
export function historyCutoff(now: Date) {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - HISTORY_MONTHS);
  return cutoff.toISOString().slice(0, 10);
}

const ISO_DAY = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;

/** Every day the statement and its time phrases state, as YYYY-MM-DD. A period counts by its last day. */
export function statedDays(statement: string, timePhrases: string[]) {
  const days = new Set<string>();
  for (const match of statement.matchAll(ISO_DAY)) {
    if (Number.isFinite(Date.parse(match[0]))) days.add(match[0]);
  }
  for (const phrase of timePhrases) {
    const isoDay = /^\d{4}-\d{2}-\d{2}$/.test(phrase.trim()) ? phrase.trim() : null;
    if (isoDay && Number.isFinite(Date.parse(isoDay))) { days.add(isoDay); continue; }
    const interval = resolveTimePhrase(phrase, null);
    const last = interval?.end ?? interval?.start ?? null;
    if (last && !interval?.relative) days.add(last);
  }
  return [...days].sort();
}

/** True when the signal states a date and every date it states is older than the cutoff. */
export function outsideHistory(input: { statement: string; timePhrases: string[]; now: Date }) {
  const days = statedDays(input.statement, input.timePhrases);
  if (!days.length) return false;
  return days[days.length - 1] < historyCutoff(input.now);
}

const YEAR = /\b(?:19|20)\d{2}\b/g;

/**
 * A window of a long page that mentions several dates and none from the cutoff year on is older history. Release
 * notes and news roots run newest first, so once a window is that old the rest of the page is older still.
 * The first window of a page is always read.
 */
export function windowIsHistorical(text: string, windowIndex: number, now: Date) {
  if (windowIndex === 0) return false;
  const years = (text.match(YEAR) ?? []).map(Number);
  if (years.length < 3) return false;
  return Math.max(...years) < Number(historyCutoff(now).slice(0, 4));
}
