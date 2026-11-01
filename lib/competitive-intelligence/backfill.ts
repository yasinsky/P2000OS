import type { FeedEntry } from "./feed-adapter";

/** One capture run for history: dated pages from a source's feed or sitemap, newest first. */

export const BACKFILL_MONTHS = 18;
export const BACKFILL_PAGES_PER_RUN = 20;

export function backfillCutoff(now: Date) {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - BACKFILL_MONTHS);
  return cutoff;
}

export function selectBackfillEntries(entries: FeedEntry[], input: { sourceUrl: string; storedUrls: ReadonlySet<string>; now: Date }) {
  const source = new URL(input.sourceUrl);
  const prefix = source.pathname.replace(/\/+$/, "");
  const cutoff = backfillCutoff(input.now).getTime();
  const seen = new Set<string>();
  const eligible = entries.filter((entry) => {
    const url = new URL(entry.url);
    const published = entry.publishedAt ? Date.parse(entry.publishedAt) : Number.NaN;
    if (url.hostname !== source.hostname || (prefix && !url.pathname.startsWith(`${prefix}/`))) return false;
    if (!Number.isFinite(published) || published < cutoff || published > input.now.getTime()) return false;
    if (input.storedUrls.has(entry.url) || seen.has(entry.url)) return false;
    seen.add(entry.url);
    return true;
  }).sort((left, right) => right.publishedAt!.localeCompare(left.publishedAt!));
  return { total: eligible.length, pages: eligible.slice(0, BACKFILL_PAGES_PER_RUN) };
}
