import { blockIdFor, findDateInText, type PageBlock, type PageLink, type PageStructure } from "./page-structure";
import { classifyPageType, isListingType, type PageType } from "./page-type";
import { CI_TAXONOMY } from "./types";

/**
 * The page card (phase 3 of the page-understanding work): a compact, checked description of what a
 * page is, what it says and what a reader can do next. A model writes it from the page's structured
 * blocks, not from the raw HTML; every claim points at a block, and the application resolves the
 * pointer to the stored text, so a card can never quote something the page does not contain.
 */

export const PAGE_CARD_SCHEMA_VERSION = "ci_page_card_v1";
export const CARD_LIMITS = { blocks: 40, totalChars: 7_000, blockChars: 600, links: 30, items: 40, keyPoints: 6, figures: 8, dates: 6, entities: 10, ctas: 6, keywords: 8 } as const;

const TOPICS = CI_TAXONOMY.map(([slug]) => slug);
const ENTITY_KINDS = ["company", "product", "person", "place", "regulation", "other"] as const;
const DATE_MEANINGS = ["published", "updated", "effective", "event", "deadline", "other"] as const;
const CTA_INTENTS = ["sign_up", "demo", "contact", "download", "read_more", "buy", "learn", "other"] as const;

// Strict structured output (OpenAI) needs every property listed as required, and models overshoot
// tight length limits, so the schema only fixes the shape and generous bounds; the validator below
// trims to the real limits and drops what the page does not support.
export const pageCardSchema = {
  type: "object",
  required: ["purpose", "reader", "summary", "takeaway", "topics", "keywords", "entities", "dates", "figures", "keyPoints", "mainBlocks", "secondaryBlocks", "ctas"],
  additionalProperties: false,
  properties: {
    purpose: { type: "string", minLength: 1, maxLength: 800 },
    reader: { type: ["string", "null"], maxLength: 600 },
    summary: { type: "string", minLength: 1, maxLength: 1_500 },
    takeaway: { type: "string", minLength: 1, maxLength: 1_000 },
    topics: { type: "array", maxItems: 12, items: { type: "string", enum: [...TOPICS] } },
    keywords: { type: "array", maxItems: 30, items: { type: "string", maxLength: 120 } },
    entities: {
      type: "array", maxItems: 30,
      items: { type: "object", required: ["name", "kind"], additionalProperties: false, properties: { name: { type: "string", maxLength: 240 }, kind: { type: "string", enum: [...ENTITY_KINDS] } } },
    },
    dates: {
      type: "array", maxItems: 20,
      items: { type: "object", required: ["date", "meaning", "block"], additionalProperties: false, properties: { date: { type: "string", maxLength: 40 }, meaning: { type: "string", enum: [...DATE_MEANINGS] }, block: { type: ["string", "null"], maxLength: 20 } } },
    },
    figures: {
      type: "array", maxItems: 30,
      items: { type: "object", required: ["value", "unit", "what", "block"], additionalProperties: false, properties: { value: { type: "string", maxLength: 120 }, unit: { type: ["string", "null"], maxLength: 120 }, what: { type: "string", maxLength: 400 }, block: { type: "string", maxLength: 20 } } },
    },
    keyPoints: {
      type: "array", maxItems: 20,
      items: { type: "object", required: ["point", "blocks"], additionalProperties: false, properties: { point: { type: "string", maxLength: 800 }, blocks: { type: "array", maxItems: 8, items: { type: "string", maxLength: 20 } } } },
    },
    mainBlocks: { type: "array", maxItems: 40, items: { type: "string", maxLength: 20 } },
    secondaryBlocks: { type: "array", maxItems: 40, items: { type: "string", maxLength: 20 } },
    ctas: {
      type: "array", maxItems: 20,
      items: { type: "object", required: ["link", "intent"], additionalProperties: false, properties: { link: { type: "string", maxLength: 20 }, intent: { type: "string", enum: [...CTA_INTENTS] } } },
    },
  },
} as const;

export interface PageCardInput {
  /** What is sent to the model. */
  prompt: Record<string, unknown>;
  /** Short aliases the model sees, mapped back to the stored block and link. */
  blocks: Map<string, PageBlock>;
  links: Map<string, PageLink>;
  /** Hash of the page's readable content; an unchanged page reuses its earlier card. */
  fingerprint: string;
}

const readable = (block: PageBlock) => block.role === "primary" || block.role === "secondary";

/** Content identity of a page: which readable blocks it has, regardless of order. */
export function contentFingerprint(page: PageStructure) {
  const ids = [...new Set(page.blocks.filter(readable).map((block) => block.id))].sort();
  const items = [...new Set(page.items.map((item) => item.url ?? item.title))].sort();
  return blockIdFor(`${ids.join(",")}|${items.join(",")}`);
}

export function buildCardInput(page: PageStructure, pageType: PageType, url: string): PageCardInput {
  const blocks = new Map<string, PageBlock>();
  const rows: Array<Record<string, unknown>> = [];
  let chars = 0;
  const wanted = page.blocks.filter((block) => readable(block) && block.region !== "nav" && block.region !== "footer");
  // A listing is read through its items; its prose is only the first few blocks (the intro).
  const limit = isListingType(pageType) ? 6 : CARD_LIMITS.blocks;
  for (const block of wanted) {
    if (blocks.size >= limit || chars >= CARD_LIMITS.totalChars) break;
    if (block.kind !== "heading" && block.text.length < 20) continue;
    const alias = `b${blocks.size + 1}`;
    const text = block.text.slice(0, CARD_LIMITS.blockChars);
    blocks.set(alias, block);
    chars += text.length;
    rows.push({ id: alias, role: block.role, ...(block.kind === "heading" ? { heading: block.level } : {}), text });
  }

  const links = new Map<string, PageLink>();
  const seen = new Set<string>();
  for (const link of page.links) {
    if ((link.kind !== "cta" && link.kind !== "content") || links.size >= CARD_LIMITS.links || seen.has(link.href) || !link.text.trim()) continue;
    seen.add(link.href);
    links.set(`l${links.size + 1}`, link);
  }

  return {
    prompt: {
      page: { url, type: pageType, title: page.title, description: page.description, language: page.language, dates: page.dates.slice(0, 6).map((date) => date.iso) },
      blocks: rows,
      items: page.items.slice(0, CARD_LIMITS.items).map((item) => ({ title: item.title, date: item.date?.iso ?? null, teaser: item.teaser.slice(0, 160) })),
      links: [...links].map(([id, link]) => ({ id, text: link.text.slice(0, 80), kind: link.kind, internal: link.sameSite, under: link.context.slice(0, 80) })),
    },
    blocks, links, fingerprint: contentFingerprint(page),
  };
}

export interface PageCard {
  schemaVersion: string;
  pageType: PageType;
  purpose: string;
  reader: string | null;
  summary: string;
  takeaway: string;
  topics: string[];
  keywords: string[];
  entities: Array<{ name: string; kind: string }>;
  dates: Array<{ iso: string; meaning: string; blockId: string | null }>;
  figures: Array<{ value: string; unit: string | null; what: string; blockId: string; excerpt: string }>;
  keyPoints: Array<{ point: string; blockIds: string[]; excerpts: string[] }>;
  mainBlockIds: string[];
  secondaryBlockIds: string[];
  ctas: Array<{ label: string; href: string; intent: string; leadsTo: PageType | null; internal: boolean | null }>;
}

export interface CardValidation {
  card: PageCard | null;
  /** Items the model produced that the page does not support (kept out of the card). */
  dropped: string[];
  rejection: string | null;
}

const squash = (value: string) => value.toLowerCase().replace(/[\s ,]+/g, "");
/** Text trimmed to a limit at a word boundary, marked with an ellipsis, never cut mid-word. */
export function clip(value: string, max: number) {
  const text = value.trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const boundary = cut.lastIndexOf(" ");
  return `${(boundary > max * 0.6 ? cut.slice(0, boundary) : cut).replace(/[\s,;:.\-–—]+$/, "")}…`;
}
const asString = (value: unknown, max: number) => (typeof value === "string" ? clip(value, max) : "");
const asId = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Where a link leads, judged from its URL alone; null when the URL says nothing reliable. */
export function leadsTo(href: string): PageType | null {
  if (!/^https?:/i.test(href)) return null;
  const guess = classifyPageType({ url: href, title: "", ogType: null, jsonLdTypes: [], itemCount: 0, dateCount: 0, blockCount: 60, primaryChars: 3_000 });
  return guess.confidence >= 0.6 && guess.type !== "other" ? guess.type : null;
}

/**
 * Checks model output against the page. Pointers must resolve; figures must appear in the block they
 * cite; dates must be in that block or in the page metadata; links must be ones the page has. Anything
 * unsupported is dropped and listed, and a card with no supported content is rejected.
 */
export function validatePageCard(raw: unknown, input: PageCardInput, page: PageStructure, pageType: PageType): CardValidation {
  const dropped: string[] = [];
  if (!raw || typeof raw !== "object") return { card: null, dropped, rejection: "NOT_AN_OBJECT" };
  const data = raw as Record<string, unknown>;
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const block = (alias: unknown) => (typeof alias === "string" ? input.blocks.get(alias) : undefined);

  const purpose = asString(data.purpose, 200);
  const summary = asString(data.summary, 320);
  if (!purpose || !summary) return { card: null, dropped, rejection: "MISSING_PURPOSE_OR_SUMMARY" };

  const keyPoints: PageCard["keyPoints"] = [];
  for (const item of list(data.keyPoints).slice(0, CARD_LIMITS.keyPoints)) {
    const point = asString((item as Record<string, unknown>)?.point, 220);
    const resolved = list((item as Record<string, unknown>)?.blocks).map(block).filter((entry): entry is PageBlock => Boolean(entry));
    if (!point || resolved.length === 0) { dropped.push(`key point without a valid block: ${point.slice(0, 60)}`); continue; }
    keyPoints.push({ point, blockIds: resolved.map((entry) => entry.id), excerpts: resolved.map((entry) => entry.text.slice(0, 240)) });
  }

  // The main blocks are the ones the model marked; when it marked none that resolve, the blocks its
  // key points rest on are the main information by definition.
  const marked = [...new Set(list(data.mainBlocks).map(block).filter((entry): entry is PageBlock => Boolean(entry)).map((entry) => entry.id))];
  const mainBlockIds = marked.length > 0 ? marked : [...new Set(keyPoints.flatMap((point) => point.blockIds))];
  const secondaryBlockIds = [...new Set(list(data.secondaryBlocks).map(block).filter((entry): entry is PageBlock => Boolean(entry)).map((entry) => entry.id))].filter((id) => !mainBlockIds.includes(id));
  // A listing is understood through its items, so it may have none of its own key points.
  if (keyPoints.length === 0 && !(isListingType(pageType) && page.items.length > 0)) return { card: null, dropped, rejection: "NO_SUPPORTED_KEY_POINTS" };
  if (mainBlockIds.length === 0 && !isListingType(pageType)) return { card: null, dropped, rejection: "NO_VALID_MAIN_BLOCKS" };

  const figures: PageCard["figures"] = [];
  for (const item of list(data.figures).slice(0, CARD_LIMITS.figures)) {
    const entry = item as Record<string, unknown>;
    const source = block(entry?.block);
    const value = asId(entry?.value, 40);
    // A figure is a number: "#N/A" or "n/a" copied from a broken table cell is not one.
    if (!source || !value || !/\d/.test(value) || !squash(source.text).includes(squash(value))) { dropped.push(`figure not in its block, or not a number: ${value}`); continue; }
    figures.push({ value, unit: asString(entry.unit, 30) || null, what: asString(entry.what, 120), blockId: source.id, excerpt: source.text.slice(0, 240) });
  }

  const known = new Set(page.dates.map((date) => date.iso));
  const dates: PageCard["dates"] = [];
  for (const item of list(data.dates).slice(0, CARD_LIMITS.dates)) {
    const entry = item as Record<string, unknown>;
    const iso = asId(entry?.date, 10);
    const source = block(entry?.block);
    const inBlock = source ? findDateInText(source.text)?.iso : undefined;
    // Supported by the cited block's own text, or by the page's metadata (published/modified dates).
    const supported = (inBlock && (inBlock === iso || inBlock.startsWith(iso) || iso.startsWith(inBlock))) || known.has(iso);
    if (!iso || !supported) { dropped.push(`date not supported by the page: ${iso}`); continue; }
    dates.push({ iso, meaning: (DATE_MEANINGS as readonly string[]).includes(String(entry.meaning)) ? String(entry.meaning) : "other", blockId: source?.id ?? null });
  }

  const ctas: PageCard["ctas"] = [];
  for (const item of list(data.ctas).slice(0, CARD_LIMITS.ctas)) {
    const entry = item as Record<string, unknown>;
    const link = typeof entry?.link === "string" ? input.links.get(entry.link) : undefined;
    if (!link) { dropped.push("call to action with a link the page does not have"); continue; }
    ctas.push({ label: link.text, href: link.href, intent: (CTA_INTENTS as readonly string[]).includes(String(entry.intent)) ? String(entry.intent) : "other", leadsTo: leadsTo(link.href), internal: link.sameSite });
  }

  const entities = new Map<string, { name: string; kind: string }>();
  for (const item of list(data.entities).slice(0, CARD_LIMITS.entities)) {
    const entry = item as Record<string, unknown>;
    const name = asString(entry?.name, 80);
    if (name && !entities.has(name.toLowerCase())) entities.set(name.toLowerCase(), { name, kind: (ENTITY_KINDS as readonly string[]).includes(String(entry.kind)) ? String(entry.kind) : "other" });
  }

  return {
    dropped, rejection: null,
    card: {
      schemaVersion: PAGE_CARD_SCHEMA_VERSION, pageType, purpose, reader: asString(data.reader, 160) || null, summary,
      takeaway: asString(data.takeaway, 240), topics: [...new Set(list(data.topics).filter((topic): topic is string => (TOPICS as string[]).includes(String(topic))))].slice(0, 5),
      keywords: [...new Set(list(data.keywords).map((keyword) => asString(keyword, 40).toLowerCase()).filter(Boolean))].slice(0, CARD_LIMITS.keywords),
      entities: [...entities.values()], dates, figures, keyPoints, mainBlockIds, secondaryBlockIds, ctas,
    },
  };
}
