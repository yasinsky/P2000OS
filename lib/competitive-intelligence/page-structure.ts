import { parseDocument } from "htmlparser2";
import { decodeEntities, normalizeEvidenceText, stripConsentBanners } from "./content";

/**
 * Deterministic page structure (Phase 1 of the page-understanding work). No AI, no network.
 * Turns HTML into addressable blocks with a region and a stable content-hash ID, the links and
 * their context, repeated list items (blog roots, changelogs, forum indexes), dates and a
 * template key. Later phases label, classify and de-duplicate on top of these identities;
 * nothing here replaces `extractHtmlDocument`, which keeps feeding stored evidence.
 */

export const PAGE_STRUCTURE_VERSION = "2";

export type BlockRegion = "main" | "aside" | "nav" | "header" | "footer" | "unknown";
export type BlockKind = "heading" | "paragraph" | "list_item" | "quote" | "code" | "row";
export type BlockRole = "primary" | "secondary" | "navigation" | "boilerplate";
export type LinkKind = "cta" | "content" | "navigation" | "footer" | "contact" | "social";
export type DatePrecision = "day" | "month";

export interface PageBlock {
  /** Stable across fetches: hash of the normalized text. A changed block gets a new ID. */
  id: string;
  ordinal: number;
  region: BlockRegion;
  kind: BlockKind;
  /** Heading level for heading blocks, 0 otherwise. */
  level: number;
  /** Nearest preceding headings, outermost first. */
  headingPath: string[];
  text: string;
  simhash: string;
  role: BlockRole;
  linkCount: number;
}

export interface PageLink {
  href: string;
  text: string;
  kind: LinkKind;
  region: BlockRegion;
  sameSite: boolean | null;
  blockOrdinal: number | null;
  /** Nearest heading above the link: where a reader meets it. */
  context: string;
}

export interface PageItem {
  title: string;
  url: string | null;
  date: PageDate | null;
  teaser: string;
  /** Items found in the same repeated group share a group index. */
  group: number;
}

export interface PageDate {
  iso: string;
  precision: DatePrecision;
  source: "meta" | "json_ld" | "time_element" | "text";
  /** Whether a metadata date says when the page was first published or when it was changed; unset when the source does not say. */
  role?: "published" | "modified";
}

export interface PageStructure {
  version: string;
  title: string;
  description: string | null;
  language: string | null;
  canonicalUrl: string | null;
  ogType: string | null;
  noindex: boolean;
  jsonLdTypes: string[];
  dates: PageDate[];
  blocks: PageBlock[];
  links: PageLink[];
  items: PageItem[];
  /** Layout fingerprint that ignores list length, so a blog root keeps one skeleton as it grows. */
  skeletonHash: string;
  stats: { blockCount: number; totalChars: number; primaryChars: number; boilerplateChars: number; linkCount: number; itemCount: number };
}

export interface ParsePageOptions {
  /** Final URL of the page; resolves relative links and decides sameSite. */
  url?: string;
  /** Block IDs seen on many pages of the same host (site chrome). Those become boilerplate. */
  boilerplateBlockIds?: ReadonlySet<string>;
}

interface Node {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: Node[];
}

const MAX_HTML_CHARS = 2_500_000;
const MAX_DEPTH = 180;
const MAX_BLOCKS = 1_500;
const MAX_BLOCK_CHARS = 1_200;
const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg", "iframe", "head", "canvas", "object", "embed"]);
const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "body", "dd", "details", "div", "dl", "dt", "fieldset",
  "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li",
  "main", "nav", "ol", "p", "pre", "section", "summary", "table", "tbody", "thead", "tr", "ul", "br",
]);
const HEADING = /^h([1-6])$/;

// ---------- hashing (synchronous, non-cryptographic: identity within one company's pages) ----------

function hash53(value: string, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

function hex(value: number, length: number) {
  return value.toString(16).padStart(length, "0").slice(-length);
}

/** Text identity: case, spacing and zero-width characters do not change a block; digits do. */
export function canonicalBlockText(text: string) {
  return text.normalize("NFKC").replace(/[​-‍﻿]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function blockIdFor(text: string) {
  return `b${hex(hash53(canonicalBlockText(text)), 13)}`;
}

export function simhash32(text: string) {
  const words = canonicalBlockText(text).split(/[^\p{L}\p{N}%$€£.]+/u).filter(Boolean);
  if (words.length === 0) return "00000000";
  const shingles = words.length < 3 ? words : words.slice(0, words.length - 2).map((_, index) => words.slice(index, index + 3).join(" "));
  const votes = new Array<number>(32).fill(0);
  for (const shingle of shingles) {
    const bits = hash53(shingle, 7) % 4294967296;
    for (let bit = 0; bit < 32; bit += 1) votes[bit] += Math.floor(bits / 2 ** bit) % 2 === 1 ? 1 : -1;
  }
  let out = 0;
  for (let bit = 0; bit < 32; bit += 1) if (votes[bit] > 0) out += 2 ** bit;
  return hex(out, 8);
}

export function simhashDistance(a: string, b: string) {
  let distance = 0;
  const x = Number.parseInt(a, 16);
  const y = Number.parseInt(b, 16);
  for (let bit = 0; bit < 32; bit += 1) if (Math.floor(x / 2 ** bit) % 2 !== Math.floor(y / 2 ** bit) % 2) distance += 1;
  return distance;
}

// ---------- small helpers ----------

function attr(node: Node, name: string) {
  return node.attribs?.[name] ?? "";
}

function cleanText(value: string) {
  return normalizeEvidenceText(decodeEntities(value)).replace(/\s+/g, " ").trim();
}

function textOf(node: Node, depth = 0): string {
  if (depth > MAX_DEPTH) return "";
  if (node.type === "text") return node.data ?? "";
  if (node.type !== "tag" || SKIP_TAGS.has(node.name ?? "")) return "";
  const own = (node.children ?? []).map((child) => textOf(child, depth + 1)).join(BLOCK_TAGS.has(node.name ?? "") ? "\n" : " ");
  return own;
}

function findAll(node: Node, test: (node: Node) => boolean, out: Node[] = [], depth = 0) {
  if (depth > MAX_DEPTH) return out;
  for (const child of node.children ?? []) {
    if (child.type === "text") continue;
    if (test(child)) out.push(child);
    if (!SKIP_TAGS.has(child.name ?? "") || child.name === "head") findAll(child, test, out, depth + 1);
  }
  return out;
}

function resolveUrl(href: string, base: string | undefined) {
  try {
    const url = new URL(href, base);
    if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:" && url.protocol !== "tel:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function monthNumber(name: string) {
  const index = MONTHS.indexOf(name.slice(0, 3).toLowerCase());
  return index === -1 ? null : index + 1;
}

const pad2 = (value: number) => String(value).padStart(2, "0");
const validYear = (year: number) => year >= 1990 && year <= 2100;

/** Finds the first calendar date in a piece of text; returns day or month precision. */
export function findDateInText(text: string): Omit<PageDate, "source"> | null {
  const iso = text.match(/\b(\d{4})-(\d{2})(?:-(\d{2}))?(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?\b/);
  if (iso) {
    const [year, month, day] = [Number(iso[1]), Number(iso[2]), iso[3] ? Number(iso[3]) : null];
    if (validYear(year) && month >= 1 && month <= 12 && (day === null || (day >= 1 && day <= 31))) {
      return day === null ? { iso: `${year}-${pad2(month)}`, precision: "month" } : { iso: `${year}-${pad2(month)}-${pad2(day)}`, precision: "day" };
    }
  }
  const monthName = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const mdy = text.match(new RegExp(`\\b${monthName}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i"));
  if (mdy) {
    const [month, day, year] = [monthNumber(mdy[1]), Number(mdy[2]), Number(mdy[3])];
    if (month && validYear(year) && day >= 1 && day <= 31) return { iso: `${year}-${pad2(month)}-${pad2(day)}`, precision: "day" };
  }
  const dmy = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthName}\\.?,?\\s+(\\d{4})\\b`, "i"));
  if (dmy) {
    const [day, month, year] = [Number(dmy[1]), monthNumber(dmy[2]), Number(dmy[3])];
    if (month && validYear(year) && day >= 1 && day <= 31) return { iso: `${year}-${pad2(month)}-${pad2(day)}`, precision: "day" };
  }
  const my = text.match(new RegExp(`\\b${monthName}\\.?,?\\s+(\\d{4})\\b`, "i"));
  if (my) {
    const [month, year] = [monthNumber(my[1]), Number(my[2])];
    if (month && validYear(year)) return { iso: `${year}-${pad2(month)}`, precision: "month" };
  }
  return null;
}

// ---------- regions ----------

function regionFor(node: Node, inherited: BlockRegion): BlockRegion {
  const tag = node.name ?? "";
  const role = attr(node, "role").toLowerCase();
  const marker = `${attr(node, "class")} ${attr(node, "id")}`.toLowerCase();
  if (tag === "nav" || role === "navigation" || /\b(breadcrumbs?|navbar|site-nav|main-nav|nav-menu|mega-?menu|skip-link)\b/.test(marker)) return "nav";
  if (tag === "footer") return inherited === "main" ? "aside" : "footer";
  if (role === "contentinfo" || /\b(site-footer|page-footer|global-footer)\b/.test(marker)) return "footer";
  if (tag === "aside" || role === "complementary" || /\b(sidebar|side-bar|widget-area|related-(posts|articles)|recommended|newsletter|share-buttons?|social-share)\b/.test(marker)) return "aside";
  if (tag === "header") return inherited === "main" ? "main" : "header";
  if (role === "banner") return "header";
  if (tag === "main" || tag === "article" || role === "main") return "main";
  return inherited;
}

function roleFor(region: BlockRegion, kind: BlockKind, text: string, id: string, boilerplate: ReadonlySet<string> | undefined): BlockRole {
  if (boilerplate?.has(id)) return "boilerplate";
  if (region === "nav") return "navigation";
  if (region === "footer") return "boilerplate";
  if (region === "header") return text.length > 80 ? "secondary" : "navigation";
  if (region === "aside") return "secondary";
  if (kind !== "heading" && text.length < 14 && region !== "main") return "boilerplate";
  return "primary";
}

// ---------- link classification ----------

const CTA_TEXT = /^(get started|get a demo|get demo|start( free| now| trial)?|sign ?up|sign up free|try( it)?( free| now)?|book( a)?( demo| call| meeting)?|request( a)?( demo| quote| access)?|contact( us| sales)?|talk to (sales|us)|schedule|download|buy( now)?|subscribe|join|learn more|see pricing|view pricing|watch( demo)?|read (the )?(case study|more)|register)\b/i;
const SOCIAL_HOST = /(^|\.)(linkedin|twitter|x|facebook|instagram|youtube|github|tiktok|threads|mastodon|discord|slack)\.(com|org|gg)$/i;

function linkKind(node: Node, text: string, region: BlockRegion, href: string): LinkKind {
  if (href.startsWith("mailto:") || href.startsWith("tel:")) return "contact";
  try {
    if (SOCIAL_HOST.test(new URL(href).hostname) && region !== "main") return "social";
  } catch { /* handled by resolveUrl */ }
  const cls = `${attr(node, "class")} ${attr(node, "role")}`.toLowerCase();
  if (/\b(btn|button|cta|call-to-action)\b/.test(cls) || attr(node, "data-cta") || CTA_TEXT.test(text.trim())) {
    if (region === "main" || region === "header" || region === "aside" || region === "unknown") return "cta";
  }
  if (region === "nav" || region === "header") return "navigation";
  if (region === "footer") return "footer";
  return "content";
}

// ---------- metadata ----------

function readMetadata(root: Node, baseUrl: string | undefined) {
  const metas = findAll(root, (node) => node.name === "meta");
  const meta = (key: string) => {
    const found = metas.find((node) => [attr(node, "property"), attr(node, "name")].some((value) => value.toLowerCase() === key));
    const content = found ? cleanText(attr(found, "content")) : "";
    return content || null;
  };
  const titleNode = findAll(root, (node) => node.name === "title")[0];
  const h1 = findAll(root, (node) => node.name === "h1")[0];
  const title = (titleNode && cleanText(textOf(titleNode))) || meta("og:title") || (h1 && cleanText(textOf(h1))) || "";
  const canonicalNode = findAll(root, (node) => node.name === "link" && attr(node, "rel").toLowerCase().split(/\s+/).includes("canonical"))[0];
  const canonicalUrl = canonicalNode ? resolveUrl(attr(canonicalNode, "href"), baseUrl) : null;
  const html = findAll(root, (node) => node.name === "html")[0];
  const language = (html && attr(html, "lang").toLowerCase().slice(0, 12)) || meta("og:locale")?.toLowerCase() || null;

  const jsonLdTypes: string[] = [];
  const dates: PageDate[] = [];
  const addDate = (raw: unknown, source: PageDate["source"], role?: PageDate["role"]) => {
    if (typeof raw !== "string") return;
    const found = findDateInText(raw);
    if (found) dates.push({ ...found, source, ...(role ? { role } : {}) });
  };
  for (const key of ["article:published_time", "article:modified_time", "og:published_time", "datepublished", "date"]) addDate(meta(key), "meta", key === "article:modified_time" ? "modified" : key === "date" ? undefined : "published");
  const visit = (value: unknown, depth = 0) => {
    if (depth > 6 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach((item) => visit(item, depth + 1)); return; }
    const record = value as Record<string, unknown>;
    const type = record["@type"];
    for (const item of Array.isArray(type) ? type : type ? [type] : []) if (typeof item === "string") jsonLdTypes.push(item);
    addDate(record.datePublished, "json_ld", "published");
    addDate(record.dateModified, "json_ld", "modified");
    for (const nested of Object.values(record)) visit(nested, depth + 1);
  };
  for (const script of findAll(root, (node) => node.name === "script" && attr(node, "type").toLowerCase().includes("ld+json"))) {
    try { visit(JSON.parse((script.children ?? []).map((child) => child.data ?? "").join("").trim())); } catch { /* malformed JSON-LD is common; ignore */ }
  }
  return {
    title, canonicalUrl, language,
    description: meta("description") ?? meta("og:description"),
    ogType: meta("og:type"),
    noindex: /noindex/i.test(meta("robots") ?? ""),
    jsonLdTypes: [...new Set(jsonLdTypes)].slice(0, 12),
    dates,
  };
}

// ---------- block walk ----------

interface Walker {
  blocks: PageBlock[];
  links: PageLink[];
  buffer: string[];
  pendingLinks: Array<{ href: string; text: string; node: Node; region: BlockRegion; context: string }>;
  headingPath: string[];
  baseUrl: string | undefined;
  baseHost: string | null;
  boilerplate: ReadonlySet<string> | undefined;
  overflow: boolean;
}

function flush(w: Walker, region: BlockRegion, kind: BlockKind, level: number) {
  const text = cleanText(w.buffer.join(" ")).replace(/(?:\s*\|\s*)+$/, "").slice(0, MAX_BLOCK_CHARS);
  w.buffer = [];
  const pending = w.pendingLinks;
  w.pendingLinks = [];
  let ordinal: number | null = null;
  if (text && w.blocks.length < MAX_BLOCKS) {
    ordinal = w.blocks.length;
    const id = blockIdFor(text);
    if (level > 0) w.headingPath = [...w.headingPath.slice(0, level - 1), text.slice(0, 160)];
    w.blocks.push({
      id, ordinal, region, kind, level, headingPath: level > 0 ? w.headingPath.slice(0, -1) : [...w.headingPath],
      text, simhash: simhash32(text), role: roleFor(region, kind, text, id, w.boilerplate), linkCount: pending.length,
    });
  } else if (text) w.overflow = true;
  for (const link of pending) {
    let sameSite: boolean | null = null;
    try { sameSite = w.baseHost ? new URL(link.href).hostname.replace(/^www\./, "") === w.baseHost : null; } catch { sameSite = null; }
    w.links.push({
      href: link.href, text: link.text.slice(0, 200), kind: linkKind(link.node, link.text, link.region, link.href),
      region: link.region, sameSite, blockOrdinal: ordinal, context: link.context,
    });
  }
}

function walk(w: Walker, node: Node, region: BlockRegion, depth: number, anchor: { href: string; node: Node; text: string[] } | null) {
  if (depth > MAX_DEPTH) return;
  if (node.type === "text") {
    const value = node.data ?? "";
    if (value.trim()) { w.buffer.push(value); anchor?.text.push(value); }
    return;
  }
  if (node.type !== "tag") return;
  const tag = node.name ?? "";
  if (SKIP_TAGS.has(tag) || (node.attribs && "hidden" in node.attribs) || attr(node, "aria-hidden") === "true") return;
  const here = regionFor(node, region);
  const heading = tag.match(HEADING);
  const isBlock = BLOCK_TAGS.has(tag);

  if (isBlock) flush(w, region, "paragraph", 0);
  if (tag === "img") { const alt = cleanText(attr(node, "alt")); if (alt && anchor) { w.buffer.push(alt); anchor.text.push(alt); } return; }
  if (tag === "br") return;

  let active = anchor;
  if (tag === "a" && !anchor) {
    const href = resolveUrl(attr(node, "href"), w.baseUrl);
    if (href && attr(node, "href").trim() && !attr(node, "href").trim().startsWith("#")) active = { href, node, text: [] };
  }
  const startedAnchor = active !== anchor;

  const kindFor: BlockKind = heading ? "heading" : tag === "li" ? "list_item" : tag === "blockquote" ? "quote" : tag === "pre" ? "code" : tag === "tr" ? "row" : "paragraph";
  for (const child of node.children ?? []) walk(w, child, here, depth + 1, active);
  if (tag === "td" || tag === "th") w.buffer.push(" | ");

  if (startedAnchor && active) {
    const text = cleanText(active.text.join(" ")) || cleanText(attr(node, "aria-label")) || cleanText(attr(node, "title"));
    w.pendingLinks.push({ href: active.href, text, node, region: here, context: w.headingPath[w.headingPath.length - 1] ?? "" });
  }
  if (isBlock && tag !== "br") flush(w, here, kindFor, heading ? Number(heading[1]) : 0);
}

// ---------- repeated items ----------

function signature(node: Node) {
  const classes = attr(node, "class").split(/\s+/).filter(Boolean).slice(0, 2).sort().join(".");
  return `${node.name}.${classes}`;
}

const ITEM_TAGS = new Set(["li", "article", "div", "section", "tr", "a"]);

function readItem(node: Node, baseUrl: string | undefined, group: number): PageItem | null {
  const text = cleanText(textOf(node));
  if (text.length < 12 || text.length > 1_800) return null;
  const headingNode = findAll(node, (child) => HEADING.test(child.name ?? ""))[0];
  const anchors = findAll(node, (child) => child.name === "a" && !!attr(child, "href").trim() && !attr(child, "href").trim().startsWith("#"));
  const anchor = (headingNode && findAll(headingNode, (child) => child.name === "a")[0]) || (node.name === "a" ? node : anchors[0]) || null;
  const title = cleanText(headingNode ? textOf(headingNode) : anchor ? textOf(anchor) : text).slice(0, 200);
  if (!title) return null;
  const timeNode = findAll(node, (child) => child.name === "time")[0];
  const dateText = (timeNode && (attr(timeNode, "datetime") || textOf(timeNode))) || text;
  const found = findDateInText(dateText);
  return {
    title,
    url: anchor ? resolveUrl(attr(anchor, "href"), baseUrl) : null,
    date: found ? { ...found, source: timeNode ? "time_element" : "text" } : null,
    teaser: cleanText(text.replace(title, "")).slice(0, 240),
    group,
  };
}

function findItems(root: Node, baseUrl: string | undefined) {
  const items: PageItem[] = [];
  let group = 0;
  const visit = (node: Node, region: BlockRegion, depth: number) => {
    if (depth > MAX_DEPTH || node.type !== "tag" || SKIP_TAGS.has(node.name ?? "")) return;
    const here = regionFor(node, region);
    if (here === "nav" || here === "footer") return;
    const children = (node.children ?? []).filter((child) => child.type === "tag" && ITEM_TAGS.has(child.name ?? ""));
    const counts = new Map<string, Node[]>();
    for (const child of children) counts.set(signature(child), [...(counts.get(signature(child)) ?? []), child]);
    const best = [...counts.values()].sort((a, b) => b.length - a.length)[0];
    if (best && best.length >= 3) {
      const read = best.map((child) => readItem(child, baseUrl, group)).filter((item): item is PageItem => item !== null);
      const linked = read.filter((item) => item.url).length;
      if (read.length >= 3 && linked / read.length >= 0.6) {
        items.push(...read);
        group += 1;
        return;
      }
    }
    for (const child of node.children ?? []) visit(child, here, depth + 1);
  };
  visit(root, "unknown", 0);
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.url ?? `${item.title}|${item.date?.iso ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 200);
}

// ---------- skeleton and template ----------

/** Skeleton looks at the first blocks only, so it can be re-derived from the stored (capped) blocks. */
export const SKELETON_BLOCKS = 200;

export const blockToken = (block: Pick<PageBlock, "region" | "kind" | "level">) => `${block.region}:${block.kind}${block.level || ""}`;

/**
 * Layout fingerprint: which kinds of block appear, in which region, ignoring how many and in what
 * order. Two captures of the same page differ by a paragraph, a longer list or a reordered widget;
 * the set of block kinds stays the same, so they share one template.
 */
export function skeletonHashOf(tokens: string[]) {
  return hex(hash53([...new Set(tokens)].sort().join(">")), 12);
}

function skeletonOf(blocks: PageBlock[]) {
  return skeletonHashOf(blocks.slice(0, SKELETON_BLOCKS).map(blockToken));
}

// Leaf pages that are fixed parts of a site, not one-per-item slugs.
const FIXED_LEAVES = new Set(["pricing", "overview", "features", "security", "careers", "about", "contact", "faq", "integrations", "partners", "customers", "demo", "login", "signup", "platform", "legal", "privacy", "terms"]);

/**
 * Replaces variable path segments so sibling pages share one pattern: numbers, dates, ids, and the
 * leaf under a section (/blog/some-post, /resources/company-profiles/acme). A page directly under
 * the root keeps its name, and so do the fixed leaves above.
 */
export function urlPathPattern(url: string) {
  try {
    const parsed = new URL(url);
    const raw = parsed.pathname.split("/").filter(Boolean).map((segment) => segment.toLowerCase());
    const segments = raw.map((segment, index) => {
      if (/^\d+$/.test(segment) || /^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(segment)) return "*";
      if (index > 0 && (segment.length > 28 || segment.split("-").length >= 4)) return "*";
      const leaf = index === raw.length - 1;
      // The first segment may be a locale prefix, so "/en/news" has its section at depth 2 and its leaf is "news".
      const underSection = index >= (/^[a-z]{2}(-[a-z]{2})?$/.test(raw[0]) ? 2 : 1);
      if (leaf && underSection && !FIXED_LEAVES.has(segment)) return "*";
      return segment;
    });
    return `${parsed.hostname.replace(/^www\./, "")}/${segments.join("/")}`;
  } catch {
    return "";
  }
}

export function templateKey(url: string, structure: Pick<PageStructure, "skeletonHash">) {
  return `${urlPathPattern(url)}#${structure.skeletonHash}`;
}

// ---------- public API ----------

/** Only the head of a page: its metadata dates, type and whether it is a list of items. Cheaper than the full structure. */
export function readPageDates(html: string, options: { url?: string } = {}) {
  const root = parseDocument(stripConsentBanners(html.slice(0, MAX_HTML_CHARS))) as unknown as Node;
  const meta = readMetadata(root, options.url);
  const bodyNode = findAll(root, (node) => node.name === "body")[0] ?? root;
  return { ogType: meta.ogType, jsonLdTypes: meta.jsonLdTypes, dates: meta.dates, itemCount: findItems(bodyNode, options.url).length };
}

export function parsePageStructure(html: string, options: ParsePageOptions = {}): PageStructure {
  const capped = html.slice(0, MAX_HTML_CHARS);
  const root = parseDocument(stripConsentBanners(capped)) as unknown as Node;
  const meta = readMetadata(root, options.url);
  const bodyNode = findAll(root, (node) => node.name === "body")[0] ?? root;
  let baseHost: string | null = null;
  try { baseHost = options.url ? new URL(options.url).hostname.replace(/^www\./, "") : null; } catch { baseHost = null; }

  const walker: Walker = {
    blocks: [], links: [], buffer: [], pendingLinks: [], headingPath: [],
    baseUrl: options.url, baseHost, boilerplate: options.boilerplateBlockIds, overflow: false,
  };
  walk(walker, bodyNode, "unknown", 0, null);
  flush(walker, "unknown", "paragraph", 0);

  const dates = [...meta.dates];
  const seen = new Set(dates.map((date) => date.iso));
  for (const timeNode of findAll(bodyNode, (node) => node.name === "time").slice(0, 20)) {
    const found = findDateInText(attr(timeNode, "datetime") || textOf(timeNode));
    if (found && !seen.has(found.iso)) { dates.push({ ...found, source: "time_element" }); seen.add(found.iso); }
  }
  for (const block of walker.blocks.filter((item) => item.region !== "nav" && item.region !== "footer").slice(0, 12)) {
    const found = findDateInText(block.text);
    if (found && !seen.has(found.iso)) { dates.push({ ...found, source: "text" }); seen.add(found.iso); }
  }

  const items = findItems(bodyNode, options.url);
  const sum = (role: BlockRole[]) => walker.blocks.filter((block) => role.includes(block.role)).reduce((total, block) => total + block.text.length, 0);
  return {
    version: PAGE_STRUCTURE_VERSION,
    title: meta.title,
    description: meta.description,
    language: meta.language,
    canonicalUrl: meta.canonicalUrl,
    ogType: meta.ogType,
    noindex: meta.noindex,
    jsonLdTypes: meta.jsonLdTypes,
    dates: dates.slice(0, 24),
    blocks: walker.blocks,
    links: walker.links.slice(0, 600),
    items,
    skeletonHash: skeletonOf(walker.blocks),
    stats: {
      blockCount: walker.blocks.length,
      totalChars: sum(["primary", "secondary", "navigation", "boilerplate"]),
      primaryChars: sum(["primary"]),
      boilerplateChars: sum(["navigation", "boilerplate"]),
      linkCount: walker.links.length,
      itemCount: items.length,
    },
  };
}

export interface BlockDiff {
  added: PageBlock[];
  removedIds: string[];
  unchangedIds: string[];
  /** Blocks that are new but nearly identical to a removed one: an edit, not a new statement. */
  edited: Array<{ from: string; to: PageBlock; distance: number }>;
}

/**
 * Compares a page against its previous version by block identity. Only `added` blocks that are
 * not near-copies of a removed block need extraction; the rest were already read.
 */
export function diffBlocks(previous: Pick<PageBlock, "id" | "simhash">[], next: PageBlock[], nearDistance = 4): BlockDiff {
  const before = new Set(previous.map((block) => block.id));
  const after = new Set(next.map((block) => block.id));
  const removed = previous.filter((block) => !after.has(block.id));
  const fresh = next.filter((block) => !before.has(block.id));
  const edited: BlockDiff["edited"] = [];
  const added: PageBlock[] = [];
  const used = new Set<string>();
  for (const block of fresh) {
    const match = removed
      .filter((candidate) => !used.has(candidate.id))
      .map((candidate) => ({ candidate, distance: simhashDistance(candidate.simhash, block.simhash) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (match && match.distance <= nearDistance && block.text.length > 40) {
      used.add(match.candidate.id);
      edited.push({ from: match.candidate.id, to: block, distance: match.distance });
    } else added.push(block);
  }
  return { added, removedIds: removed.map((block) => block.id), unchangedIds: next.filter((block) => before.has(block.id)).map((block) => block.id), edited };
}
