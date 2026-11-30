import { comparableUrl } from "./listing-crawl";

/**
 * What changed on a listing or index page between two captures: which pages appeared and which
 * disappeared. This is the cheap answer to "did a new product page / post show up?" without
 * re-reading every page. Pure: reading the stored captures and fetching new pages stay in the service.
 */

export interface ListedPage {
  url: string;
  title: string;
  dateIso?: string | null;
}

export interface PageListDiff {
  /** Which list the comparison used: repeated items when the page has them, otherwise in-content links. */
  basis: "items" | "links" | "none";
  added: ListedPage[];
  removed: ListedPage[];
  /** Pages on both captures. */
  kept: number;
  /** Added pages we already hold as evidence (for example found through another source). */
  addedAlreadyStored: number;
  summary: string;
}

const MAX_LISTED = 50;

function inScope(url: string, listingUrl: string) {
  const target = new URL(url);
  const listing = new URL(listingUrl);
  if (target.hostname !== listing.hostname.replace(/^www\./, "")) return false;
  const prefix = listing.pathname.replace(/\/+$/, "");
  return !prefix || target.pathname.startsWith(`${prefix}/`);
}

/** One entry per page: normalised URL, same site, inside the listing's section, not the listing itself. */
export function normalizeListedPages(pages: ListedPage[], listingUrl: string): Map<string, ListedPage> {
  const listing = comparableUrl(listingUrl);
  const result = new Map<string, ListedPage>();
  for (const page of pages) {
    const url = comparableUrl(page.url, listingUrl);
    if (!url || url === listing || !inScope(url, listingUrl) || result.has(url)) continue;
    result.set(url, { ...page, url });
  }
  return result;
}

export function diffPageLists(
  input: { previous: ListedPage[]; next: ListedPage[]; basis: "items" | "links"; listingUrl: string; storedUrls?: Iterable<string> },
): PageListDiff {
  const previous = normalizeListedPages(input.previous, input.listingUrl);
  const next = normalizeListedPages(input.next, input.listingUrl);
  const stored = new Set<string>();
  for (const url of input.storedUrls ?? []) { const comparable = comparableUrl(url); if (comparable) stored.add(comparable); }
  const added = [...next.values()].filter((page) => !previous.has(page.url));
  const removed = [...previous.values()].filter((page) => !next.has(page.url));
  const kept = next.size - added.length;
  const addedAlreadyStored = added.filter((page) => stored.has(page.url)).length;
  return {
    basis: input.basis,
    added: added.slice(0, MAX_LISTED),
    removed: removed.slice(0, MAX_LISTED),
    kept,
    addedAlreadyStored,
    summary: describePageListDiff({ added: added.length, removed: removed.length, kept, addedAlreadyStored }),
  };
}

export function describePageListDiff(counts: { added: number; removed: number; kept: number; addedAlreadyStored: number }) {
  if (!counts.added && !counts.removed) return counts.kept ? `No pages added or removed (${counts.kept} listed).` : "";
  const parts: string[] = [];
  if (counts.added) {
    const fresh = counts.added - counts.addedAlreadyStored;
    const stored = !counts.addedAlreadyStored ? "" : fresh ? ` (${fresh} not stored yet)` : counts.added === 1 ? " (already stored)" : " (all already stored)";
    parts.push(`${counts.added} new page${counts.added === 1 ? "" : "s"}${stored}`);
  }
  if (counts.removed) parts.push(`${counts.removed} removed`);
  return `${parts.join(", ")}.`;
}
