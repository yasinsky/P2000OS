/**
 * Feed adapter: turns RSS, Atom, sitemap and sitemap-index XML into a flat list of
 * dated entries. One light request replaces crawling a release-notes site or help
 * center, and the dates give timeline-ready `publishedAt` values. Pure; the caller
 * fetches the bytes (robots-checked, throttled) and passes the text in.
 */

export type FeedKind = "rss" | "atom" | "sitemap" | "sitemap_index";

export interface FeedEntry {
  url: string;
  title: string | null;
  publishedAt: string | null;
}

export interface ParsedFeed {
  kind: FeedKind;
  entries: FeedEntry[];
}

export const FEED_ENTRY_LIMIT = 200;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(value: string) {
  return value
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name])
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .trim();
}

function tagText(block: string, tag: string) {
  const match = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? decode(match[1]) : null;
}

function isoDate(value: string | null) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function absolute(href: string | null, baseUrl: string) {
  if (!href) return null;
  try {
    const url = new URL(href, baseUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function blocks(xml: string, tag: string) {
  return [...xml.matchAll(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, "gi"))].map((match) => match[0]);
}

export function parseFeed(xml: string, baseUrl: string, limit = FEED_ENTRY_LIMIT): ParsedFeed | null {
  const head = xml.slice(0, 2_000).toLowerCase();
  const entries: FeedEntry[] = [];
  const push = (entry: FeedEntry | null) => {
    if (entry && entries.length < limit && !entries.some((item) => item.url === entry.url)) entries.push(entry);
  };
  if (/<sitemapindex\b/.test(head)) {
    for (const block of blocks(xml, "sitemap")) {
      const url = absolute(tagText(block, "loc"), baseUrl);
      if (url) push({ url, title: null, publishedAt: isoDate(tagText(block, "lastmod")) });
    }
    return { kind: "sitemap_index", entries };
  }
  if (/<urlset\b/.test(head)) {
    for (const block of blocks(xml, "url")) {
      const url = absolute(tagText(block, "loc"), baseUrl);
      if (url) push({ url, title: null, publishedAt: isoDate(tagText(block, "lastmod")) });
    }
    return { kind: "sitemap", entries };
  }
  if (/<rss\b|<rdf:rdf\b/.test(head) || (/<channel\b/.test(xml.slice(0, 4_000).toLowerCase()) && /<item\b/i.test(xml))) {
    for (const block of blocks(xml, "item")) {
      const url = absolute(tagText(block, "link") ?? tagText(block, "guid"), baseUrl);
      if (!url) continue;
      push({
        url,
        title: tagText(block, "title"),
        publishedAt: isoDate(tagText(block, "pubDate") ?? tagText(block, "dc:date")),
      });
    }
    return { kind: "rss", entries };
  }
  if (/<feed\b/.test(head)) {
    for (const block of blocks(xml, "entry")) {
      const links = [...block.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0]);
      const alternate = links.find((tag) => !/rel=["']?(?:self|enclosure|replies)/i.test(tag)) ?? links[0];
      const href = alternate?.match(/\bhref=["']([^"']+)["']/i)?.[1] ?? null;
      const url = absolute(href ? decode(href) : null, baseUrl);
      if (!url) continue;
      push({
        url,
        title: tagText(block, "title"),
        publishedAt: isoDate(tagText(block, "published") ?? tagText(block, "updated")),
      });
    }
    return { kind: "atom", entries };
  }
  return null;
}
