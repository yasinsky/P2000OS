import { findMarketMentions, resolveMarketName } from "./markets";
import type { CiGeoStrength } from "./geo-signals";

/**
 * Where a company is physically and legally present, read from the pages a company scan collects:
 * offices and head-office statements (about, contact, imprint, legal pages) and legal entities
 * ("Vicosight Oy" is a Finnish entity). These are static facts, so they are strong predictors of a
 * company's home market and a corroborating cue for content about the same market.
 * Deterministic and dependency-free; precision over recall (an unclear mention is skipped).
 */

export type CompanyPresenceKind = "hq" | "office" | "legal_entity";

export type CompanyPresence = {
  marketId: string;
  relation: "based_in" | "operates_in";
  kind: CompanyPresenceKind;
  /** The office city or legal entity name that justifies it. */
  label: string;
  sourceUrl: string;
  strength: CiGeoStrength;
};

export type PresenceDocument = { url: string; text: string };

/** Unambiguous legal-form suffixes and the country they belong to. */
const SUFFIX_COUNTRY: [RegExp, string][] = [
  [/^Oyj?$/, "fi"],
  [/^AB$/, "se"],
  [/^ASA$/, "no"],
  [/^(A\/S|ApS)$/, "dk"],
  [/^B\.?V\.?$/i, "nl"],
  [/^(S\.?A\.?S\.?|SARL)$/i, "fr"],
  [/^S\.?L\.?$/, "es"],
  [/^(S\.?r\.?l\.?|S\.?p\.?A\.?)$/, "it"],
  [/^Sp\. z o\.o\.$/, "pl"],
  [/^Pty\.? Ltd\.?$/i, "au"],
  [/^Pte\.? Ltd\.?$/i, "sg"],
  [/^K\.?K\.?$/, "jp"],
];

/** Suffixes shared by several countries: only usable when a candidate country is named nearby. */
const AMBIGUOUS_SUFFIX: [RegExp, string[]][] = [
  [/^(GmbH|AG)$/, ["de", "at", "ch"]],
  [/^(Ltd\.?|Limited)$/i, ["gb", "ie"]],
  [/^(Inc\.?|LLC|Corp\.?)$/i, ["us", "ca"]],
  [/^N\.?V\.?$/i, ["nl", "be"]],
];

const SUFFIX_SOURCE = "Oyj?|AB|ASA|A\\/S|ApS|B\\.?V\\.?|S\\.?A\\.?S\\.?|SARL|S\\.?L\\.?|S\\.?r\\.?l\\.?|S\\.?p\\.?A\\.?|Sp\\. z o\\.o\\.|Pty\\.? Ltd\\.?|Pte\\.? Ltd\\.?|K\\.?K\\.?|GmbH|AG|Ltd\\.?|Limited|Inc\\.?|LLC|Corp\\.?|N\\.?V\\.?";

/** Cities that name a country on their own. Not exhaustive: unlisted cities are simply not read. */
const CITY_COUNTRY: Record<string, string> = {
  helsinki: "fi", espoo: "fi", tampere: "fi", stockholm: "se", gothenburg: "se", göteborg: "se", malmö: "se",
  oslo: "no", bergen: "no", copenhagen: "dk", københavn: "dk", aarhus: "dk",
  amsterdam: "nl", rotterdam: "nl", utrecht: "nl", eindhoven: "nl", brussels: "be", antwerp: "be", ghent: "be",
  london: "gb", manchester: "gb", edinburgh: "gb", leeds: "gb", bristol: "gb", dublin: "ie", cork: "ie",
  berlin: "de", munich: "de", münchen: "de", hamburg: "de", frankfurt: "de", cologne: "de", köln: "de", stuttgart: "de", düsseldorf: "de",
  vienna: "at", wien: "at", zurich: "ch", zürich: "ch", geneva: "ch", basel: "ch",
  paris: "fr", lyon: "fr", madrid: "es", barcelona: "es", milan: "it", milano: "it", rome: "it", lisbon: "pt", warsaw: "pl", krakow: "pl", kraków: "pl",
  "new york": "us", boston: "us", chicago: "us", austin: "us", seattle: "us", "san francisco": "us", "los angeles": "us", atlanta: "us", denver: "us",
  toronto: "ca", vancouver: "ca", montreal: "ca", sydney: "au", melbourne: "au", brisbane: "au", auckland: "nz", wellington: "nz",
  tokyo: "jp", osaka: "jp", singapore: "sg", mumbai: "in", bangalore: "in", bengaluru: "in", delhi: "in", dubai: "ae", "abu dhabi": "ae",
  johannesburg: "za", "cape town": "za", "são paulo": "br", "sao paulo": "br", "mexico city": "mx",
};
const CITY_NAMES = Object.keys(CITY_COUNTRY).sort((a, b) => b.length - a.length);
const CITY_PATTERN = new RegExp(`(?<![\\p{L}\\p{N}])(${CITY_NAMES.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "giu");

/** Pages that state facts about the company itself. */
const STATIC_PAGE = /\/(about|about-us|company|contact|contact-us|imprint|impressum|legal|terms|privacy|locations?|offices?|team|who-we-are|over-ons|kontakt|ueber-uns|a-propos|nosotros)(\/|$|[?#.-])/i;
const HQ_CUE = /\b(head\s?quarters?|headquartered|head office|registered office|registered address|hq|main office|we(?:'|’)re based in|we are based in|based in|sitz|siège)\b/giu;
const OFFICE_CUE = /\b(offices?|locations?|visit us|find us|kantoor|kantoren|büro|büros|standort|standorte|bureau|bureaux|oficinas?)\b/giu;

function citiesIn(text: string): { marketId: string; label: string }[] {
  const out: { marketId: string; label: string }[] = [];
  for (const match of text.matchAll(CITY_PATTERN)) {
    const marketId = CITY_COUNTRY[match[1].toLowerCase()];
    if (marketId) out.push({ marketId, label: match[1] });
  }
  return out;
}

function place(text: string) {
  const found = new Map<string, string>();
  for (const city of citiesIn(text)) if (!found.has(city.marketId)) found.set(city.marketId, city.label);
  for (const mention of findMarketMentions(text)) {
    const market = resolveMarketName(mention.matched);
    // Only countries name a place; a region ("Nordics", "EMEA") is not an office.
    if (market && market.length === 2 && !found.has(market)) found.set(market, mention.matched);
  }
  return found;
}

function officeFindings(doc: PresenceDocument, isStatic: boolean): CompanyPresence[] {
  const out: CompanyPresence[] = [];
  const text = doc.text;
  const scan = (pattern: RegExp, hq: boolean) => {
    for (const cue of text.matchAll(pattern)) {
      const at = cue.index ?? 0;
      // Static pages list places after the cue ("Offices: Helsinki, Stockholm"); "Helsinki office" puts it just before.
      const end = at + cue[0].length;
      // The place belongs to the same sentence as the cue; "Our offices: Helsinki. Customers in Germany" stops at the full stop.
      const after = text.slice(end, end + (hq ? 120 : 160)).split(/[.!?](?:\s|$)/)[0];
      const before = text.slice(Math.max(0, at - 40), at).split(/[.!?]\s/).pop() ?? "";
      const window = `${before}${cue[0]}${after}`;
      for (const [marketId, label] of place(window)) {
        out.push({
          marketId, relation: hq ? "based_in" : "operates_in", kind: hq ? "hq" : "office", label, sourceUrl: doc.url,
          strength: isStatic ? "strong" : "moderate",
        });
      }
    }
  };
  // Elsewhere (blog, news) only an explicit office/headquarters statement counts, not "based in" in running prose.
  scan(HQ_CUE, true);
  scan(OFFICE_CUE, false);
  return out;
}

function nameTokens(name: string) {
  return name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3);
}

function entityFindings(doc: PresenceDocument, companyName: string, known: readonly string[]): CompanyPresence[] {
  const out: CompanyPresence[] = [];
  const tokens = new Set(nameTokens(companyName));
  const pattern = new RegExp(`((?:[\\p{Lu}][\\p{L}0-9&'’-]*\\s){0,3}[\\p{Lu}][\\p{L}0-9&'’-]*)\\s+(${SUFFIX_SOURCE})(?![\\p{L}\\p{N}])`, "gu");
  for (const match of doc.text.matchAll(pattern)) {
    const name = match[1].trim();
    const suffix = match[2];
    const ours = nameTokens(name).some((t) => tokens.has(t)) || known.some((k) => k.toLowerCase().includes(name.toLowerCase()));
    if (!ours) continue;
    const label = `${name} ${suffix}`;
    const direct = SUFFIX_COUNTRY.find(([re]) => re.test(suffix));
    if (direct) { out.push({ marketId: direct[1], relation: "based_in", kind: "legal_entity", label, sourceUrl: doc.url, strength: "strong" }); continue; }
    const ambiguous = AMBIGUOUS_SUFFIX.find(([re]) => re.test(suffix));
    if (!ambiguous) continue;
    const at = match.index ?? 0;
    const near = place(doc.text.slice(Math.max(0, at - 200), at + match[0].length + 200));
    const candidates = ambiguous[1].filter((id) => near.has(id));
    // Exactly one candidate country nearby; two means the suffix cannot decide.
    if (candidates.length === 1) out.push({ marketId: candidates[0], relation: "based_in", kind: "legal_entity", label, sourceUrl: doc.url, strength: "moderate" });
  }
  return out;
}

const RANK: Record<CiGeoStrength, number> = { strong: 3, moderate: 2, weak: 1 };

/**
 * Offices and legal entities found in a company's scanned pages. `legalEntities` are the names a
 * person already confirmed on the company profile; they are read as entities even when no page
 * repeats them.
 */
export function extractCompanyPresence(input: { companyName: string; legalEntities?: readonly string[]; documents: readonly PresenceDocument[] }): CompanyPresence[] {
  const known = input.legalEntities ?? [];
  const found: CompanyPresence[] = [];
  for (const doc of input.documents) {
    const isStatic = STATIC_PAGE.test(safePath(doc.url));
    if (isStatic) found.push(...entityFindings(doc, input.companyName, known));
    found.push(...officeFindings(doc, isStatic));
  }
  for (const entity of known) {
    found.push(...entityFindings({ url: "profile:legal-entities", text: entity }, input.companyName, [entity]));
  }
  // One row per market and relation (the store keys on them): the strongest wins, a legal entity beats an office on a tie.
  const KIND_RANK: Record<CompanyPresenceKind, number> = { legal_entity: 3, hq: 2, office: 1 };
  const best = new Map<string, CompanyPresence>();
  for (const item of found) {
    const key = `${item.marketId}|${item.relation}`;
    const current = best.get(key);
    if (!current || RANK[item.strength] > RANK[current.strength] || (RANK[item.strength] === RANK[current.strength] && KIND_RANK[item.kind] > KIND_RANK[current.kind])) best.set(key, item);
  }
  return [...best.values()];
}

function safePath(url: string) {
  try { return new URL(url).pathname + "/"; } catch { return `${url}/`; }
}
