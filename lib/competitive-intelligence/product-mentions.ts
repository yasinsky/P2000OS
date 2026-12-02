import { isGenericSupportHeading, offeringKey, offeringWords } from "./support-offerings";

/**
 * Product names found in files a person gave the workspace: slides and documents, release notes and forwarded emails (pure).
 * No model and no fetch. A name already known (from the website, the support site or a person) is matched wherever it is
 * written; a name nobody else lists is accepted only when it is clearly a product heading, and is never taken from a
 * stray word in running text.
 */

export type MentionSource = "upload" | "release_notes" | "email";

export interface MentionDocument {
  id: string;
  title: string;
  source: MentionSource;
  text: string;
  /** The product a release-notes entry says it is about. */
  product?: string | null;
}

export interface MentionedProduct {
  name: string;
  key: string;
  sources: MentionSource[];
  /** Titles of the documents that name it, at most three. */
  titles: string[];
}

export interface MentionResult {
  /** Known products (by offeringKey) and where else they are named. */
  known: Map<string, MentionedProduct>;
  /** Names nobody else lists that read as product headings. */
  added: MentionedProduct[];
}

const MAX_TEXT = 20_000;
const MAX_ADDED = 15;

/** Headings of decks and mail that organise the document and do not name a product. */
const NOT_A_PRODUCT = /^(agenda|overview|summary|executive summary|introduction|intro|roadmap|pricing|thank you|thanks|questions|q ?& ?a|contents|table of contents|next steps|customers?|customer stor(y|ies)|case stud(y|ies)|why|how|what|demo|team|about( us)?|key takeaways|takeaways|highlights|features?|benefits|background|goals|objectives|conclusion|market|competition|competitors|architecture|timeline|appendix|title|slide \d+|notes?|speaker notes|new|update|updates|fixed|fixes|improved|improvements|added|changed|changes|bug fixes|enhancements|release|releases|version|hi|hello|dear|regards|best regards|kind regards|unsubscribe|forwarded message|sent|from|to|cc|subject|date|image|figure|table|chart|screenshot|webinar|event|events|news|newsletter|learn more|read more|register( now)?|join us|contact us|book a demo|get started|request a demo|download)$/i;

const LEAD_IN = /^(introducing|announcing|meet|new[:\s-]+|now available[:\s-]+|launching|say hello to|welcome to|what'?s new in)\s+/i;

const MONTHS = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|mon(day)?|tue(s(day)?)?|wed(nesday)?|thu(r(s(day)?)?)?|fri(day)?|sat(urday)?|sun(day)?|q[1-4]|v?\d+(\.\d+)*)$/i;

function esc(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const isNameWord = (word: string) => /^[A-Z][A-Za-z0-9&+.-]*$/.test(word) || /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(word);

function clean(value: string) {
  return value.replace(/[*_`#>|]+/g, " ").replace(/\s+/g, " ").replace(/^[\s:–—-]+|[\s:–—-]+$/g, "").trim();
}

/** Lines that act as headings: markdown headings, the first line under a "Slide N" marker, bold-only lines and an email's subject. */
function headingsOf(doc: MentionDocument): string[] {
  const out: string[] = [];
  const lines = doc.text.slice(0, MAX_TEXT).split(/\r?\n/);
  let afterSlide = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      const text = clean(heading[1] ?? "");
      afterSlide = /^slide \d+$/i.test(text);
      if (!afterSlide && text) out.push(text);
      continue;
    }
    if (afterSlide) {
      afterSlide = false;
      if (line.length <= 80) out.push(clean(line));
      continue;
    }
    const bold = /^\*\*([^*]{2,80})\*\*:?$/.exec(line);
    if (bold) out.push(clean(bold[1] ?? ""));
  }
  if (doc.source === "email" && doc.title) out.push(clean(doc.title.replace(/^((re|fwd?|fw)\s*:\s*)+/i, "")));
  if (doc.source === "release_notes" && doc.title) out.push(clean(doc.title));
  return out.filter((text) => text.length >= 3 && text.length <= 80);
}

const RELEASE_SUFFIX = /^(.+?)\s+(enhancements?|improvements?|updates?|fixes|changes)$/i;
const GENERIC_PREFIX = /^(bug|security|performance|general|other|minor|major|small|new|recent|product|platform|ui|ux|api|admin|accessibility|stability|various|misc(ellaneous)?|important|breaking|known|note|warning|tip|board|team|company|weekly|monthly|quarterly|annual|status|project|sales|marketing|product|progress|roadmap|budget|customer|monthly)(\s|$)/i;

/** "Vicosight Preflight now supports X" → null; "CtrlPrint Preflight" → "Preflight"; "Introducing Preflight" → "Preflight". */
function productInHeading(heading: string, brands: readonly string[]): { name: string; branded: boolean } | null {
  let text = heading;
  let branded = false;
  const lead = LEAD_IN.exec(text);
  if (lead) { text = text.slice(lead[0].length); branded = true; }
  for (const brand of brands) {
    const cleaned = brand.trim();
    if (cleaned.length < 3) continue;
    const match = new RegExp(`^${esc(cleaned)}['’]?s?\\s+`, "i").exec(text);
    if (match) { text = text.slice(match[0].length); branded = true; break; }
  }
  // "Preflight enhancements" and "Preflight: Nonbreaking spaces detection" open with a product. A name only seen this way needs two documents, like any other heading.
  const suffixed = RELEASE_SUFFIX.exec(text);
  if (suffixed && !NOT_A_PRODUCT.test(text) && !GENERIC_PREFIX.test(suffixed[1]!)) text = suffixed[1]!;
  else {
    const colon = /^([^:]{3,40}):\s+\S/.exec(text);
    if (colon && !GENERIC_PREFIX.test(colon[1]!)) text = colon[1]!;
  }
  const words = text.replace(/[:.!?]+$/, "").split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3) return null;
  if (!words.every((word) => isNameWord(word) && !MONTHS.test(word))) return null;
  const name = words.join(" ");
  if (name.length < 3 || name.length > 40 || NOT_A_PRODUCT.test(name) || isGenericSupportHeading(name)) return null;
  if (!offeringKey(name, brands)) return null;
  return { name, branded };
}

function knownPattern(name: string, brands: readonly string[]): RegExp | null {
  const words = offeringWords(name, brands).flatMap((word) => word.split(/(?<=[a-z])(?=[A-Z])/));
  if (!words.length) return null;
  const joined = words.map(esc).join("[\\s-]*");
  if (joined.replace(/\[\\s-\]\*|\\/g, "").length < 4) return null;
  return new RegExp(`(?<![A-Za-z0-9])${joined}(?![A-Za-z0-9])`, "g");
}

const RELEASE_WORD = /^\s*(?::|[–—-]\s)|^\s+(enhancements?|improvements?|updates?|fixes|changes|features?|release notes?|health|widgets?)\b/i;

/** "Preflight enhancements" and "Preflight: Nonbreaking spaces detection" open with the product; "Review the plan" does not. */
function startsWithName(heading: string, matched: string, brands: readonly string[]): boolean {
  let text = heading.replace(LEAD_IN, "");
  for (const brand of brands) {
    const cleaned = brand.trim();
    if (cleaned.length < 3) continue;
    const brandMatch = new RegExp(`^${esc(cleaned)}['’]?s?\\s+`, "i").exec(text);
    if (brandMatch) { text = text.slice(brandMatch[0].length); break; }
  }
  return text.toLowerCase().startsWith(matched.toLowerCase()) && RELEASE_WORD.test(text.slice(matched.length));
}

const PRODUCT_NOUN = /^\s+(module|add-?in|app|tool|product|feature|plug-?in|software|platform|solution|release)\b/i;

/**
 * A single plain word ("Integrate", "Review") is a product only where it is written as a name: it is a whole heading (a brand or an
 * announcement word may come first), follows a brand ("Vicosight Review"), or is followed by a product noun ("the Review module").
 * A capital letter mid-sentence or a heading that merely contains the word ("Review the plan") is not enough.
 */
function isNameUse(text: string, index: number, matched: string, multiWord: boolean, headings: ReadonlySet<string>, brands: readonly string[]): boolean {
  if (/^[A-Z]/.test(matched) === false && !/[a-z][A-Z]/.test(matched)) return multiWord && matched.length >= 8;
  if (multiWord) return true;
  for (const heading of headings) {
    const named = productInHeading(heading, brands);
    if (named && named.name.toLowerCase() === matched.toLowerCase()) return true;
    if (startsWithName(heading, matched, brands)) return true;
  }
  const before = text.slice(Math.max(0, index - 40), index).replace(/\s+$/, "");
  const brandBefore = brands.some((brand) => brand.trim().length >= 3 && new RegExp(`${esc(brand.trim())}['’]?s?$`, "i").test(before));
  return brandBefore || PRODUCT_NOUN.test(text.slice(index + matched.length, index + matched.length + 20));
}

export function findProductMentions(documents: readonly MentionDocument[], context: { brandNames: readonly string[]; known: ReadonlyArray<{ name: string }> }): MentionResult {
  const brands = context.brandNames;
  const known = new Map<string, MentionedProduct>();
  const knownKeys = new Set<string>();
  const patterns: Array<{ key: string; name: string; pattern: RegExp; multiWord: boolean }> = [];
  for (const item of context.known) {
    const key = offeringKey(item.name, brands);
    if (!key || knownKeys.has(key)) continue;
    knownKeys.add(key);
    const pattern = knownPattern(item.name, brands);
    if (pattern) patterns.push({ key, name: item.name, pattern, multiWord: offeringWords(item.name, brands).length > 1 || /[a-z][A-Z]/.test(item.name.replace(/^\S/, "")) });
  }
  const note = (map: Map<string, MentionedProduct>, key: string, name: string, doc: MentionDocument) => {
    const entry = map.get(key) ?? { name, key, sources: [], titles: [] };
    if (!entry.sources.includes(doc.source)) entry.sources.push(doc.source);
    if (doc.title && entry.titles.length < 3 && !entry.titles.includes(doc.title)) entry.titles.push(doc.title);
    map.set(key, entry);
  };

  const candidates = new Map<string, { name: string; hits: number; branded: boolean; docs: Set<string>; docList: MentionDocument[] }>();
  for (const doc of documents) {
    const text = doc.text.slice(0, MAX_TEXT);
    const headings = headingsOf(doc);
    const headingSet = new Set(headings);
    for (const { key, name, pattern, multiWord } of patterns) {
      pattern.lastIndex = 0;
      for (const match of text.matchAll(pattern)) {
        if (isNameUse(text, match.index ?? 0, match[0], multiWord, headingSet, brands)) { note(known, key, name, doc); break; }
      }
    }
    // A release-notes entry says which product it is about.
    const declared = doc.product ? clean(doc.product) : "";
    const found = [...(declared ? [{ name: declared, branded: true }] : []), ...headings.map((heading) => productInHeading(heading, brands))];
    for (const item of found) {
      if (!item) continue;
      const key = offeringKey(item.name, brands);
      if (!key || NOT_A_PRODUCT.test(item.name) || item.name.length > 60) continue;
      if (knownKeys.has(key)) { note(known, key, item.name, doc); continue; }
      const entry = candidates.get(key) ?? { name: item.name, hits: 0, branded: false, docs: new Set<string>(), docList: [] };
      entry.hits += 1;
      entry.branded ||= item.branded;
      if (!entry.docs.has(doc.id)) { entry.docs.add(doc.id); entry.docList.push(doc); }
      candidates.set(key, entry);
    }
  }
  const added: MentionedProduct[] = [];
  const own = new Set(brands.map((brand) => offeringKey(brand)).filter(Boolean));
  for (const [key, entry] of candidates) {
    // Clearly a product heading: written as one ("Introducing X", "<Company> X", a release note's product) or a heading that comes back in two
    // different documents. A header repeated on every slide of one deck is a running header, not a product.
    if (own.has(key) || !(entry.branded || entry.docs.size >= 2)) continue;
    const mentioned: MentionedProduct = { name: entry.name, key, sources: [], titles: [] };
    for (const doc of entry.docList) {
      if (!mentioned.sources.includes(doc.source)) mentioned.sources.push(doc.source);
      if (doc.title && mentioned.titles.length < 3 && !mentioned.titles.includes(doc.title)) mentioned.titles.push(doc.title);
    }
    added.push(mentioned);
  }
  added.sort((left, right) => right.sources.length - left.sources.length || left.name.localeCompare(right.name));
  return { known, added: added.slice(0, MAX_ADDED) };
}
