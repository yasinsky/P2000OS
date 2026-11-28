/**
 * Geo-affinity inference (migration 0060). Pure and deterministic: given text, a source URL and
 * stored context it proposes affinity candidates, each with a cue and a strength, and it resolves
 * stored rows into one status. Nothing here calls a model. See docs/geo-language-layer.md.
 *
 * Strength is about how much a cue proves, not how likely it is to be right in general:
 * a locale path proves where a page is aimed (strong); a spelling variant only hints (weak).
 * "Unknown" (no usable cue) is never the same as "global" (an explicit universality cue).
 */
import { findMarketMentions, isWithin, minimalCover, overlaps, resolveMarketName } from "./markets";

export const CI_GEO_RELATIONS = ["targets", "applies_in", "about", "based_in", "operates_in"] as const;
export type CiGeoRelation = (typeof CI_GEO_RELATIONS)[number];

export const CI_GEO_CUES = [
  "explicit_statement",
  "locale_path",
  "regulation_territory",
  "currency",
  "timezone",
  "spelling",
  "tld",
  "company_prior",
  "ai_relation",
  "manual",
] as const;
export type CiGeoCue = (typeof CI_GEO_CUES)[number];

export const CI_GEO_STRENGTHS = ["strong", "moderate", "weak"] as const;
export type CiGeoStrength = (typeof CI_GEO_STRENGTHS)[number];

export type GeoCandidate = {
  marketId: string;
  relation: CiGeoRelation;
  cue: CiGeoCue;
  strength: CiGeoStrength;
  matchedText: string;
  origin: "rule" | "ai" | "manual";
};

const RANK: Record<CiGeoStrength, number> = { weak: 1, moderate: 2, strong: 3 };
const TIER: CiGeoStrength[] = ["weak", "weak", "moderate", "strong"];

/** Relations that say what a subject is aimed at or governed by; the rest are only context. */
const TARGETING: readonly CiGeoRelation[] = ["targets", "applies_in"];
/** What a market filter and the resolved answer count: targeting, plus content that is explicitly about the market. */
const ASSOCIATED: readonly CiGeoRelation[] = [...TARGETING, "about"];
const PRESENCE: readonly CiGeoRelation[] = ["based_in", "operates_in"];

/* ------------------------------------------------------------------ URL cues */

const CC_TLD: Record<string, string> = {
  de: "de", at: "at", ch: "ch", fr: "fr", es: "es", it: "it", pt: "pt", nl: "nl", be: "be", lu: "lu", pl: "pl",
  se: "se", no: "no", dk: "dk", fi: "fi", ie: "ie", uk: "gb", au: "au", nz: "nz", jp: "jp", sg: "sg", in: "in",
  br: "br", mx: "mx", ca: "ca", za: "za", ae: "ae", eu: "eu",
};

/** Locale tags such as /de-de/, /en-gb/, /de/ at the start of a path (language-only tags are not markets). */
const LOCALE_PATH = /^\/([a-z]{2})(?:[-_]([a-z]{2}))?(?=\/|$)/i;

export function inferFromUrl(url: string | null | undefined): GeoCandidate[] {
  if (!url) return [];
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [];
  }
  const out: GeoCandidate[] = [];
  const path = LOCALE_PATH.exec(parsed.pathname);
  if (path?.[2]) {
    const market = resolveMarketName(path[2]);
    if (market) out.push({ marketId: market, relation: "targets", cue: "locale_path", strength: "strong", matchedText: path[0].slice(1), origin: "rule" });
  }
  const labels = parsed.hostname.toLowerCase().split(".");
  const tld = labels[labels.length - 1];
  // A host such as example.co.uk ends in the country code; a generic .co/.com does not.
  const market = CC_TLD[tld];
  if (market && labels.length >= 2 && !out.some((c) => c.marketId === market)) {
    out.push({ marketId: market, relation: "targets", cue: "tld", strength: "strong", matchedText: `.${tld}`, origin: "rule" });
  }
  return out;
}

/* ------------------------------------------------------------------ text cues */

const GLOBAL_PHRASES = /\b(available worldwide|worldwide availability|globally available|available globally|in all (?:markets|countries|regions)|available in \d+\+? countries|customers? (?:around|across) the world)\b/i;

/** "available in X", "for customers in X", "launching in X": a statement of who it is aimed at. */
const TARGET_PHRASE = /\b(?:[Aa]vailable (?:now )?in|[Ll]aunch(?:es|ed|ing)? in|[Rr]olling out (?:in|to)|[Ee]xpand(?:s|ed|ing)? (?:in|to|into)|[Ff]or (?:customers|clients|users|businesses|companies|teams) in|[Cc]ustomers in|[Ss]erving)\s+((?:[A-ZÀ-Ý][\p{L}.&-]*(?:\s+[A-ZÀ-Ý][\p{L}.&-]*)*)(?:(?:,|\s+and|\s+&)\s+(?:[A-ZÀ-Ý][\p{L}.&-]*(?:\s+[A-ZÀ-Ý][\p{L}.&-]*)*))*)/u;

/** "headquartered in X", "our office in X": where an organisation is, which is not who it targets. */
const BASED_PHRASE = /\b(?:[Hh]eadquartered in|[Bb]ased in|(?:[Oo]ur|[Nn]ew) (?:\w+ )?(?:office|hub|team) in|[Oo]ffices? in)\s+([A-ZÀ-Ý][\p{L}.&-]*(?:\s+[A-ZÀ-Ý][\p{L}.&-]*)*)/u;

const CURRENCIES: { pattern: RegExp; market: string; label: string }[] = [
  { pattern: /£\s?\d|\bGBP\b/, market: "gb", label: "£" },
  { pattern: /€\s?\d|\d\s?€|\bEUR\b/, market: "eu", label: "€" },
  { pattern: /\bCHF\b/, market: "ch", label: "CHF" },
  { pattern: /\bA\$\s?\d|\bAUD\b/, market: "au", label: "A$" },
  { pattern: /\bNZ\$\s?\d|\bNZD\b/, market: "nz", label: "NZ$" },
  { pattern: /\bC\$\s?\d|\bCAD\b/, market: "ca", label: "C$" },
  { pattern: /\bSEK\b/, market: "se", label: "SEK" },
  { pattern: /\bNOK\b/, market: "no", label: "NOK" },
  { pattern: /\bDKK\b/, market: "dk", label: "DKK" },
  { pattern: /¥\s?\d|\bJPY\b/, market: "jp", label: "¥" },
];

/** Time zone abbreviations. Ambiguous ones (CST, IST, BST) are left out on purpose. */
const TIMEZONES: { pattern: RegExp; markets: string[]; label: string }[] = [
  { pattern: /\b(?:CET|CEST)\b/, markets: ["eu"], label: "CET" },
  { pattern: /\b(?:EET|EEST)\b/, markets: ["eu"], label: "EET" },
  { pattern: /\b(?:PST|PDT|PT)\b(?=[\s.,)]|$)/, markets: ["us"], label: "PT" },
  { pattern: /\b(?:EST|EDT|ET)\b(?=[\s.,)]|$)/, markets: ["us"], label: "ET" },
  { pattern: /\b(?:AEST|AEDT|ACST|AWST)\b/, markets: ["au"], label: "AEST" },
  { pattern: /\bNZST|NZDT\b/, markets: ["nz"], label: "NZST" },
  { pattern: /\bJST\b/, markets: ["jp"], label: "JST" },
  { pattern: /\bSGT\b/, markets: ["sg"], label: "SGT" },
  { pattern: /\bGMT\b/, markets: ["gb", "ie"], label: "GMT" },
];

const BRITISH_SPELLING = /\b(colour|favour|behaviour|organis(?:e|ation|ations|ed|ing)|optimis(?:e|ation|ed|ing)|centre|programme|licence|analyse|catalogue|whilst)\b/i;
// Only spellings that are not also common words elsewhere count ("center", "catalog" and "while" are left out).
const AMERICAN_STRONG = /\b(color|favor|behavior|organiz(?:e|ation|ations|ed|ing)|optimiz(?:e|ation|ed|ing)|analyze)\b/i;

export type GeoTextOptions = {
  /** Time zones carry more weight for dated gatherings than for evergreen articles. */
  contentKind?: "event" | "article";
};

export function inferFromText(text: string, options: GeoTextOptions = {}): GeoCandidate[] {
  const out: GeoCandidate[] = [];
  const add = (candidate: GeoCandidate) => {
    if (!out.some((c) => c.marketId === candidate.marketId && c.cue === candidate.cue && c.relation === candidate.relation)) out.push(candidate);
  };

  const globalMatch = GLOBAL_PHRASES.exec(text);
  if (globalMatch) add({ marketId: "global", relation: "targets", cue: "explicit_statement", strength: "strong", matchedText: globalMatch[0], origin: "rule" });

  const target = TARGET_PHRASE.exec(text);
  if (target) {
    for (const part of target[1].split(/,|\s+and\s+|\s+&\s+/)) {
      const market = resolveMarketName(part.trim());
      if (market) add({ marketId: market, relation: "targets", cue: "explicit_statement", strength: "strong", matchedText: target[0], origin: "rule" });
    }
  }

  const based = BASED_PHRASE.exec(text);
  if (based) {
    const market = resolveMarketName(based[1].trim());
    if (market) add({ marketId: market, relation: "based_in", cue: "explicit_statement", strength: "strong", matchedText: based[0], origin: "rule" });
  }

  for (const currency of CURRENCIES) {
    const match = currency.pattern.exec(text);
    if (match) add({ marketId: currency.market, relation: "targets", cue: "currency", strength: "moderate", matchedText: currency.label, origin: "rule" });
  }

  for (const zone of TIMEZONES) {
    const match = zone.pattern.exec(text);
    if (!match) continue;
    const strength: CiGeoStrength = options.contentKind === "event" ? "moderate" : "weak";
    for (const market of zone.markets) add({ marketId: market, relation: "targets", cue: "timezone", strength, matchedText: zone.label, origin: "rule" });
  }

  // Spelling only separates British-style from American-style English; it cannot tell UK from Australia.
  const british = BRITISH_SPELLING.exec(text);
  const american = AMERICAN_STRONG.exec(text);
  if (british && !american) {
    for (const market of ["gb", "au", "nz", "ie"]) add({ marketId: market, relation: "targets", cue: "spelling", strength: "weak", matchedText: british[0], origin: "rule" });
  } else if (american && !british) {
    add({ marketId: "us", relation: "targets", cue: "spelling", strength: "weak", matchedText: american[0], origin: "rule" });
  }

  return out;
}

/* ---------------------------------------------------------- context-driven cues */

/** A market named by the model's free-text geography relation, mapped onto the vocabulary. */
export function fromGeographyRelation(value: string, evidenceText?: string): GeoCandidate[] {
  const marketId = resolveMarketName(value) ?? findMarketMentions(value)[0]?.marketId;
  if (!marketId) return [];
  // A bare place name is not an audience. It counts as "about" unless the cited text says who it is for.
  const targeted = evidenceText ? inferFromText(evidenceText).some((c) => c.relation === "targets" && c.cue === "explicit_statement" && overlaps(c.marketId, marketId)) : false;
  return [{ marketId, relation: targeted ? "targets" : "about", cue: "ai_relation", strength: targeted ? "moderate" : "weak", matchedText: value, origin: "ai" }];
}

export function fromRegulationTerritories(territories: readonly string[], regulationName: string): GeoCandidate[] {
  return territories.map((marketId) => ({ marketId, relation: "applies_in" as const, cue: "regulation_territory" as const, strength: "strong" as const, matchedText: regulationName, origin: "rule" as const }));
}

/** A company's declared markets are a prior only: weak, and never enough to corroborate anything. */
export function fromCompanyPrior(markets: readonly string[], companyName: string): GeoCandidate[] {
  return markets.map((marketId) => ({ marketId, relation: "operates_in" as const, cue: "company_prior" as const, strength: "weak" as const, matchedText: companyName, origin: "rule" as const }));
}

export type GeoSubjectContext = {
  text: string;
  url?: string | null;
  contentKind?: "event" | "article";
  geographyRelations?: { value: string; evidenceText?: string }[];
  regulations?: { name: string; territories: readonly string[] }[];
  companyMarkets?: readonly string[];
  companyName?: string;
};

export function inferAffinities(context: GeoSubjectContext): GeoCandidate[] {
  return [
    ...inferFromUrl(context.url),
    ...inferFromText(context.text, { contentKind: context.contentKind }),
    ...(context.geographyRelations ?? []).flatMap((r) => fromGeographyRelation(r.value, r.evidenceText ?? context.text)),
    ...(context.regulations ?? []).flatMap((r) => fromRegulationTerritories(r.territories, r.name)),
    ...fromCompanyPrior(context.companyMarkets ?? [], context.companyName ?? "company"),
  ];
}

/* ------------------------------------------------------------------ resolution */

export type StoredAffinity = Pick<GeoCandidate, "marketId" | "relation" | "cue" | "strength"> & { state?: "proposed" | "accepted" | "rejected" };

export type ResolvedAffinity =
  | { status: "unknown"; markets: []; strength: null; cues: [] }
  // `alsoIn`: specific markets that were stated alongside "global" (e.g. "operates globally ... expanded into Japan"). The
  // answer stays global, but a market filter must still find the signal under those markets.
  | { status: "global"; markets: ["global"]; strength: CiGeoStrength; cues: CiGeoCue[]; alsoIn?: string[] }
  | { status: "targeted"; markets: string[]; strength: CiGeoStrength; cues: CiGeoCue[] }
  | { status: "conflicting"; markets: string[]; strength: CiGeoStrength; cues: CiGeoCue[] };

/**
 * Collapse stored rows into one answer.
 * - A person's accepted row decides alone; a person's rejection removes that market's rows.
 * - Targeting relations (targets, applies_in) and "about" count: content that names a market is a signal for it, though "about" alone stays weak.
 * - "based_in" / "operates_in" (an office, a declared market) never decide alone, but a market that also has content about it is corroborated and becomes strong.
 * - Two independent cues of at least moderate strength for the same market corroborate to strong.
 *   The company prior never corroborates.
 * - Top-tier markets that do not overlap and rest on different cues are a conflict, not a guess.
 */
export function resolveAffinity(rows: readonly StoredAffinity[]): ResolvedAffinity {
  const rejected = new Set(rows.filter((r) => r.state === "rejected" && r.cue === "manual").map((r) => r.marketId));
  const manual = rows.filter((r) => r.cue === "manual" && r.state === "accepted" && TARGETING.includes(r.relation));
  if (manual.length) {
    const markets = minimalCover(manual.map((r) => r.marketId));
    return markets.length === 1 && markets[0] === "global"
      ? { status: "global", markets: ["global"], strength: "strong", cues: ["manual"] }
      : { status: "targeted", markets, strength: "strong", cues: ["manual"] };
  }

  const candidates = rows.filter((r) => r.state !== "rejected" && !rejected.has(r.marketId) && ASSOCIATED.includes(r.relation));
  // Spelling only says British-style or American-style English, not which country. It may back a market
  // another cue already points at, but never names one on its own (the UK/AU/NZ/IE guess was noise).
  const backed = new Set(candidates.filter((r) => r.cue !== "spelling" && r.cue !== "company_prior").map((r) => r.marketId));
  const live = candidates.filter((r) => r.cue !== "spelling" || backed.has(r.marketId));
  const presence = new Set(rows.filter((r) => r.state !== "rejected" && PRESENCE.includes(r.relation)).map((r) => r.marketId));
  const byMarket = new Map<string, StoredAffinity[]>();
  for (const row of live) byMarket.set(row.marketId, [...(byMarket.get(row.marketId) ?? []), row]);

  const scored = [...byMarket].map(([marketId, group]) => {
    let rank = Math.max(...group.map((r) => RANK[r.strength]));
    const independent = new Set(group.filter((r) => r.cue !== "company_prior" && RANK[r.strength] >= RANK.moderate).map((r) => r.cue));
    if (rank < RANK.strong && independent.size >= 2) rank = RANK.strong;
    // A static fact (an office) plus content about the same market is a strong predictor.
    if (rank < RANK.strong && presence.has(marketId) && group.some((r) => r.cue !== "company_prior")) rank = RANK.strong;
    return { marketId, rank, cues: new Set(group.map((r) => r.cue)) };
  });
  if (!scored.length) return { status: "unknown", markets: [], strength: null, cues: [] };

  const top = Math.max(...scored.map((s) => s.rank));
  const winners = scored.filter((s) => s.rank === top);
  const cues = [...new Set(winners.flatMap((w) => [...w.cues]))];
  const strength = TIER[top];
  const markets = minimalCover(winners.map((w) => w.marketId));
  const specificWinners = winners.map((w) => w.marketId).filter((id) => id !== "global");

  // A prior alone is a hint at best; it is reported but marked weak and never "conflicting".
  if (markets.length > 1 && strength !== "weak") {
    const disjoint = winners.every((a) => winners.every((b) => a === b || overlaps(a.marketId, b.marketId) || ![...a.cues].some((c) => b.cues.has(c))));
    if (disjoint && winners.some((a) => winners.some((b) => a !== b && ![...a.cues].some((c) => b.cues.has(c))))) {
      return { status: "conflicting", markets, strength, cues };
    }
  }
  if (markets.length === 1 && markets[0] === "global") {
    return specificWinners.length ? { status: "global", markets: ["global"], strength, cues, alsoIn: specificWinners } : { status: "global", markets: ["global"], strength, cues };
  }
  return { status: "targeted", markets, strength, cues };
}

/** True when a resolved affinity falls inside a filter scope ("de" is within "eu"). */
export function matchesGeoFilter(resolved: ResolvedAffinity, scopes: readonly string[]): boolean {
  if (!scopes.length) return true;
  if (scopes.includes("unknown")) return resolved.status === "unknown";
  if (resolved.status === "unknown") return false;
  const candidates = resolved.status === "global" && resolved.alsoIn ? [...resolved.markets, ...resolved.alsoIn] : resolved.markets;
  return candidates.some((m) => scopes.some((s) => (s === "global" ? m === "global" : isWithin(m, s))));
}

/* ------------------------------------------------------------- URL filter state */

/** `geo=eu,de` / `geo=global` / `geo=unknown`. Unknown ids are dropped; absent means no filter. */
export function parseGeoFilter(value: string | string[] | null | undefined, isKnown: (id: string) => boolean): string[] {
  const raw = Array.isArray(value) ? value.join(",") : (value ?? "");
  return [...new Set(raw.split(",").map((part) => part.trim().toLowerCase()).filter((id) => id === "unknown" || isKnown(id)))];
}

export function geoFilterParam(scopes: readonly string[]): string | undefined {
  return scopes.length ? scopes.join(",") : undefined;
}
