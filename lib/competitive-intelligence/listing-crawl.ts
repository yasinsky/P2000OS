import { BACKFILL_MONTHS } from "./backfill";

/**
 * Listing-driven collection (page-understanding plan, phase 5): a blog, news or changelog
 * root is read once as a list of items; only items whose page is not stored yet are fetched.
 * Pure selection lives here; fetching and storing stay in the service.
 */

export const LISTING_ITEMS_PER_RUN = 5;

export interface ListingItem {
  title: string;
  url: string | null;
  dateIso: string | null;
  datePrecision: "day" | "month" | null;
}

export interface ListingPage {
  url: string;
  title: string;
  /** Only a stated day becomes a published date; a month is never turned into a day. */
  publishedAt: string | null;
}

export interface ListingSelection {
  total: number;
  pages: ListingPage[];
  skipped: { alreadyStored: number; outsideSection: number; noLink: number; outOfRange: number; duplicate: number };
}

/** One form per page: no fragment or tracking parameters, no trailing slash. */
export function comparableUrl(url: string, base?: string) {
  try {
    const parsed = new URL(url, base);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_)/i.test(key)) parsed.searchParams.delete(key);
    parsed.hostname = parsed.hostname.replace(/^www\./, "");
    const text = parsed.toString();
    return parsed.pathname.length > 1 ? text.replace(/\/(?=(\?|$))/, "") : text;
  } catch {
    return null;
  }
}

export function selectListingItems(items: ListingItem[], input: { listingUrl: string; storedUrls: Iterable<string>; now: Date; limit?: number }): ListingSelection {
  const limit = input.limit ?? LISTING_ITEMS_PER_RUN;
  const listing = comparableUrl(input.listingUrl);
  const listingUrl = new URL(input.listingUrl);
  const prefix = listingUrl.pathname.replace(/\/+$/, "");
  const stored = new Set<string>();
  for (const url of input.storedUrls) { const comparable = comparableUrl(url); if (comparable) stored.add(comparable); }
  const cutoff = new Date(input.now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - BACKFILL_MONTHS);
  const skipped = { alreadyStored: 0, outsideSection: 0, noLink: 0, outOfRange: 0, duplicate: 0 };
  const seen = new Set<string>();
  const eligible: Array<ListingPage & { order: number; sortDate: string }> = [];
  items.forEach((item, order) => {
    const url = item.url ? comparableUrl(item.url, input.listingUrl) : null;
    if (!url) { skipped.noLink += 1; return; }
    const parsed = new URL(url);
    const sameHost = parsed.hostname === listingUrl.hostname.replace(/^www\./, "");
    if (!sameHost || url === listing || (prefix && !parsed.pathname.startsWith(`${prefix}/`))) { skipped.outsideSection += 1; return; }
    if (seen.has(url)) { skipped.duplicate += 1; return; }
    seen.add(url);
    if (stored.has(url)) { skipped.alreadyStored += 1; return; }
    if (item.dateIso) {
      const time = Date.parse(item.datePrecision === "month" ? `${item.dateIso.slice(0, 7)}-01` : item.dateIso);
      if (Number.isFinite(time) && (time < cutoff.getTime() || time > input.now.getTime())) { skipped.outOfRange += 1; return; }
    }
    eligible.push({
      url, title: item.title,
      publishedAt: item.dateIso && item.datePrecision === "day" ? `${item.dateIso.slice(0, 10)}T00:00:00.000Z` : null,
      order, sortDate: item.dateIso ?? "",
    });
  });
  // Dated items newest first, then undated ones in page order (a listing is usually newest first).
  eligible.sort((a, b) => (a.sortDate && b.sortDate ? b.sortDate.localeCompare(a.sortDate) : a.sortDate ? -1 : b.sortDate ? 1 : 0) || a.order - b.order);
  return { total: eligible.length, pages: eligible.slice(0, limit).map(({ url, title, publishedAt }) => ({ url, title, publishedAt })), skipped };
}
