/**
 * A stored page is read by the signal extractor in windows, so a long page is read to its end
 * instead of only its first lines. A window holds at most WINDOW_MAX_SPANS lines (700 characters
 * each at most) and WINDOW_MAX_CHARS characters. Window 0 numbers its lines exactly as before, so
 * evidence already cited from a page's start keeps its span ids. Each window has a hash of its
 * text; a window already read with the same hash is not read again.
 */
import { normalizeEvidenceText } from "./content";
import { historyCutoff, windowIsHistorical } from "./history-cutoff";
import { CI_PROFILE_EVIDENCE_SPAN_LIMITS, splitEvidenceLine, type ProfileScanEvidenceDocument } from "./profile-scan";

export const WINDOW_MAX_CHARS = 40_000;
export const WINDOW_MAX_SPANS = CI_PROFILE_EVIDENCE_SPAN_LIMITS.maxPerDocument;
/** What one extraction call reads: a few windows, never more than these totals. */
export const RUN_MAX_CHARS = 120_000;
export const RUN_MAX_SPANS = CI_PROFILE_EVIDENCE_SPAN_LIMITS.maxTotal;

export interface EvidenceWindow {
  evidenceId: string;
  index: number;
  count: number;
  hash: string;
  spanCount: number;
  /** The page, narrowed to this window, ready to hand to the span builder. */
  document: ProfileScanEvidenceDocument;
}

/** Fast stable hash (cyrb53) of a window's text; not a security hash. */
export function windowHash(text: string) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/** Splits one page into windows of consecutive lines. An empty page has none. */
export function evidenceWindows(document: ProfileScanEvidenceDocument): EvidenceWindow[] {
  const lines = normalizeEvidenceText(document.normalizedContent)
    .split("\n")
    .flatMap(splitEvidenceLine)
    .filter(Boolean);
  // Dates travel with their lines only when the lines still match one to one.
  const dates = document.lineDates && document.lineDates.length === lines.length ? document.lineDates : null;
  const groups: Array<{ lines: string[]; start: number }> = [];
  let current: { lines: string[]; start: number } | null = null;
  let chars = 0;
  lines.forEach((line, offset) => {
    if (!current || current.lines.length >= WINDOW_MAX_SPANS || chars + line.length + 1 > WINDOW_MAX_CHARS) {
      current = { lines: [], start: offset + 1 };
      groups.push(current);
      chars = 0;
    }
    current.lines.push(line);
    chars += line.length + 1;
  });
  return groups.map((group, index) => {
    const text = group.lines.join("\n");
    return {
      evidenceId: document.id,
      index,
      count: groups.length,
      hash: windowHash(text),
      spanCount: group.lines.length,
      document: {
        ...document,
        title: groups.length > 1 ? `${document.title} (part ${index + 1} of ${groups.length})` : document.title,
        normalizedContent: text,
        spanStart: group.start,
        lineDates: dates ? dates.slice(group.start - 1, group.start - 1 + group.lines.length) : undefined,
      },
    };
  });
}

export type WindowCoverage = Map<string, Map<number, string>>;

export interface WindowSelection {
  /** Windows this run reads, in page order. */
  selected: EvidenceWindow[];
  /** Windows of the supplied pages that still need reading after this run. */
  pendingAfter: number;
  /** Pages whose every window is covered once this run's windows are. */
  completedEvidenceIds: string[];
}

/**
 * Picks the windows an extraction call reads: those not covered with the same hash, in page order,
 * until the call's character or line budget is used. At least one window is always taken.
 */
export function selectWindows(documents: ProfileScanEvidenceDocument[], coverage: WindowCoverage | null, now?: Date): WindowSelection {
  const all = documents.map((document) => evidenceWindows(document));
  // A window of older history than the cutoff is not read, and does not keep its page waiting.
  const isPending = (window: EvidenceWindow) => coverage?.get(window.evidenceId)?.get(window.index) !== window.hash
    && !(now && windowIsHistorical(window.document.normalizedContent, window.index, now));
  const selected: EvidenceWindow[] = [];
  let chars = 0;
  let spans = 0;
  let full = false;
  for (const windows of all) {
    for (const window of windows) {
      if (!isPending(window)) continue;
      const size = window.document.normalizedContent.length;
      if (selected.length && (chars + size > RUN_MAX_CHARS || spans + window.spanCount > RUN_MAX_SPANS)) { full = true; break; }
      selected.push(window);
      chars += size;
      spans += window.spanCount;
    }
    if (full) break;
  }
  const picked = new Set(selected);
  let pendingAfter = 0;
  const completedEvidenceIds: string[] = [];
  for (const windows of all) {
    const left = windows.filter((window) => isPending(window) && !picked.has(window)).length;
    pendingAfter += left;
    if (!windows.length) completedEvidenceIds.push(documents[all.indexOf(windows)].id);
    else if (!left && windows.some((window) => picked.has(window))) completedEvidenceIds.push(windows[0].evidenceId);
  }
  return { selected, pendingAfter, completedEvidenceIds };
}

/** The most items of a listing one run reads; a listing is a list, not prose. */
export const LISTING_MAX_ITEMS = 400;
const LISTING_TITLE_MAX = 300;
const LISTING_LEAD_MAX = 400;
const LISTING_PRODUCT_LEAD_MAX = 200;

export interface ListingItemInput {
  title: string;
  dateIso: string | null;
  /** The opening text the page shows for the item. */
  teaser?: string;
}

const squash = (value: string) => value.replace(/\s+/g, " ").trim();

/** True when a title or lead names one of the company's products. */
export function mentionsProduct(text: string, products: string[]) {
  const haystack = text.toLowerCase();
  return products.some((product) => product.trim().length >= 3 && haystack.includes(product.trim().toLowerCase()));
}

/**
 * A news, blog, press, changelog, help or forum index read as the list it is: one line per item with the date the page
 * states. Titles for news-like roots; title plus opening lines for a changelog; only the items that name one of the
 * company's products for help and forum indexes (all titles when the profile lists no product).
 * Returns null when the page has too few items to be a listing, so it is read as prose.
 */
export function listingDocument(
  document: ProfileScanEvidenceDocument,
  input: { mode: "titles" | "lead" | "products"; items: ListingItemInput[]; products?: string[]; now?: Date },
): ProfileScanEvidenceDocument | null {
  const all = input.items
    .map((item) => ({ title: squash(item.title).slice(0, LISTING_TITLE_MAX), dateIso: item.dateIso, teaser: squash(item.teaser ?? "") }))
    .filter((item) => item.title);
  if (all.length < 3) return null;
  const products = input.products ?? [];
  const cutoff = input.now ? historyCutoff(input.now) : null;
  // An item dated before the cutoff is history; an undated item stays.
  const recent = cutoff ? all.filter((item) => !item.dateIso || item.dateIso.slice(0, 10) >= cutoff || (item.dateIso.length === 7 && `${item.dateIso}-31` >= cutoff)) : all;
  const chosen = input.mode === "products" && products.length ? recent.filter((item) => mentionsProduct(`${item.title} ${item.teaser}`, products)) : recent;
  const lead = input.mode === "lead" ? LISTING_LEAD_MAX : input.mode === "products" ? LISTING_PRODUCT_LEAD_MAX : 0;
  const kept = chosen.slice(0, LISTING_MAX_ITEMS).map((item) => ({
    line: lead && item.teaser && !item.title.includes(item.teaser) ? `${item.title} ${item.teaser}`.slice(0, item.title.length + 1 + lead) : item.title,
    dateIso: item.dateIso,
  }));
  const what = input.mode === "lead" ? "entries" : input.mode === "products" ? "items about the company's products" : "articles";
  return {
    ...document,
    title: `${document.title} (list of ${kept.length} ${what})`,
    normalizedContent: kept.map((item) => item.line).join("\n"),
    lineDates: kept.map((item) => item.dateIso),
  };
}
