/**
 * Finds the products, accepted partners and tracked regulations a piece of text mentions. Rules only: a name is
 * matched as whole words, case-insensitively, and names too generic to identify anything
 * ("platform", "annual reporting") never match. A single-word name (a product called "Processes"
 * or "Banking") must also be written with a capital letter in mid-sentence, as a name is, so the
 * ordinary word does not match. No model is called here.
 */

export type EntityKind = "product" | "partner" | "regulation" | "format" | "certification";

export interface MatchEntity {
  kind: EntityKind;
  /** A product's URL key, a partner's id, or a regulation's slug. */
  id: string;
  name: string;
  /** Other ways a regulation is written ("Corporate Sustainability Reporting Directive"). */
  aliases?: string[];
}

/**
 * Long forms of the regulations companies name most, so a statement that spells one out is linked
 * to the same regulation as one that uses the acronym. Keyed by the regulation's slug.
 */
export const REGULATION_ALIASES: Record<string, string[]> = {
  csrd: ["Corporate Sustainability Reporting Directive"],
  csddd: ["Corporate Sustainability Due Diligence Directive"],
  esrs: ["European Sustainability Reporting Standards"],
  esef: ["European Single Electronic Format"],
  sfdr: ["Sustainable Finance Disclosure Regulation"],
  dora: ["Digital Operational Resilience Act"],
  issb: ["International Sustainability Standards Board"],
  tcfd: ["Task Force on Climate-related Financial Disclosures"],
  gdpr: ["General Data Protection Regulation"],
};

/** Other ways a format is written, keyed by its slug. */
export const FORMAT_ALIASES: Record<string, string[]> = { ixbrl: ["Inline XBRL"] };

/** Regulations and formats are named, often by an acronym the generic-word list would reject. */
const isNamedKind = (kind: EntityKind) => kind === "regulation" || kind === "format" || kind === "certification";

export interface EntityMatch extends MatchEntity {
  /** The words in the text that matched, as written there. */
  matchedText: string;
}

/** Company-form words that do not distinguish one organisation from another. */
const COMPANY_FORMS = new Set(["inc", "incorporated", "ltd", "limited", "llc", "gmbh", "ag", "ab", "plc", "bv", "sa", "corp", "corporation", "co"]);

/** Words a product page is often named after; a name made only of these identifies nothing. */
const GENERIC = new Set([
  "a", "an", "and", "the", "of", "for", "with", "to", "in", "on", "by", "or",
  "product", "products", "platform", "platforms", "solution", "solutions", "software", "service", "services", "suite", "tool", "tools",
  "reporting", "report", "reports", "annual", "digital", "data", "management", "planning", "control", "compliance", "financial", "finance",
  "sustainability", "esg", "csrd", "esef", "xbrl", "ixbrl", "ai", "assisted", "cloud", "integration", "integrations", "features", "overview",
  "home", "about", "pricing", "blog", "news", "customers", "resources", "support", "learn", "contact", "demo",
]);

const WORD = /[\p{L}\p{N}]+/gu;

function words(name: string): string[] {
  const found = name.normalize("NFKC").toLowerCase().match(WORD) ?? [];
  while (found.length > 1 && COMPANY_FORMS.has(found[found.length - 1])) found.pop();
  return found;
}

/** The comparison form of a name: lower case, punctuation and company forms removed. */
export function normalizeEntityName(name: string): string {
  return words(name).join(" ");
}

/** Whether a name is specific enough to match on: one distinctive word of four letters or more (or a three-letter capitalised acronym), or several words with one distinctive. */
export function isMatchableName(name: string): boolean {
  const tokens = words(name);
  if (!tokens.length) return false;
  // A long number in a name is a catalogue or order number scraped from a page, not a name.
  if (tokens.some((token) => /^\d{5,}$/.test(token))) return false;
  // An acronym written in capitals (KPN, SAP, IBM, ING) is a name even at three letters.
  if (tokens.length === 1) return (tokens[0].length >= 4 || /^\p{Lu}{3}$/u.test(name.trim())) && !GENERIC.has(tokens[0]);
  return tokens.some((token) => !GENERIC.has(token) && token.length >= 3);
}

/** A capital letter that is not just the start of a sentence. */
function looksLikeName(text: string, start: number): boolean {
  if (!/\p{Lu}/u.test(text.charAt(start))) return false;
  const before = text.slice(0, start).trimEnd();
  return before.length > 0 && !/[.!?:;]$/.test(before);
}

export function matchEntities(text: string, entities: MatchEntity[]): EntityMatch[] {
  const spans = [...text.normalize("NFKC").matchAll(WORD)].map((match) => ({ word: match[0].toLowerCase(), start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
  const source = text.normalize("NFKC");
  const found = new Map<string, EntityMatch>();
  for (const entity of entities) {
    // A regulation is named by its acronym, which the generic-word list would reject ("CSRD", "ESEF").
    const names = isNamedKind(entity.kind) ? [entity.name, ...(entity.aliases ?? [])] : [entity.name];
    for (const name of names) {
      if (isNamedKind(entity.kind) ? !words(name).length : !isMatchableName(name)) continue;
      const target = words(name);
      // An acronym is matched only as written in capitals, so "MAR" or "DORA" do not match ordinary words.
      const acronym = isNamedKind(entity.kind) && target.length === 1 && name.trim() === name.trim().toUpperCase();
      for (let i = 0; i + target.length <= spans.length; i += 1) {
        if (!target.every((word, offset) => spans[i + offset].word === word)) continue;
        if (target.length === 1 && entity.kind === "product" && !looksLikeName(source, spans[i].start)) continue;
        const matchedText = source.slice(spans[i].start, spans[i + target.length - 1].end);
        if (acronym && matchedText !== matchedText.toUpperCase()) continue;
        found.set(`${entity.kind}:${entity.id}`, { ...entity, matchedText });
        break;
      }
      if (found.has(`${entity.kind}:${entity.id}`)) break;
    }
  }
  return [...found.values()];
}
