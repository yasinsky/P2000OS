import type { PageDate } from "./page-structure";

/**
 * The day a page says it was first published, from its own metadata (article:published_time,
 * JSON-LD datePublished). Conservative: only an article-type page that is not an index of items,
 * only a publication date (never a modification date or a date found in the text), only one
 * agreed day, never one in the future. Anything else has no publication date, and the signal
 * stays a standing fact until a stated date says otherwise.
 */

const ARTICLE_TYPE = /(Article|BlogPosting|Report|PressRelease)$/;

/** The last path segment of a section index ("/en/news/"), which lists articles rather than being one. */
const INDEX_SEGMENT = /^(news|newsroom|blog|blogs|press|press-releases|pressreleases|media|insights|articles|resources|updates|events|releases|stories)$/i;

function isIndexUrl(url: string | null) {
  if (!url) return false;
  try {
    const segments = new URL(url).pathname.split("/").filter(Boolean);
    return segments.length === 0 || INDEX_SEGMENT.test(segments[segments.length - 1]);
  } catch { return false; }
}

export interface PageDateInfo {
  url?: string | null;
  ogType: string | null;
  jsonLdTypes: string[];
  dates: PageDate[];
  itemCount: number;
}

export interface PublicationDate {
  /** Whole day, YYYY-MM-DD. */
  date: string;
  source: "meta" | "json_ld";
}

export function publicationDate(info: PageDateInfo, now: Date): PublicationDate | null {
  const article = info.ogType?.toLowerCase() === "article" || info.jsonLdTypes.some((type) => ARTICLE_TYPE.test(type));
  // An index of articles, or a page that only has JSON-LD to go on and lists many items, carries many dates; none is the page's.
  if (!article || isIndexUrl(info.url ?? null)) return null;
  if (info.ogType?.toLowerCase() !== "article" && info.itemCount >= 3) return null;
  const published = info.dates.filter((date) => date.role === "published" && date.precision === "day" && (date.source === "meta" || date.source === "json_ld"));
  const days = [...new Set(published.map((date) => date.iso.slice(0, 10)))];
  if (days.length !== 1 || days[0] > now.toISOString().slice(0, 10)) return null;
  return { date: days[0], source: published.find((date) => date.iso.slice(0, 10) === days[0])!.source as PublicationDate["source"] };
}
