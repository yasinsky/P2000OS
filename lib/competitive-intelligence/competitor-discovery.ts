import type { CiRecognitionResult } from "./recognition";
import { normalizedOrganisationDomain } from "./recognition";
import { normalizePublicUrl } from "./validation";
import { CI_DISCOVERY_METHODS, type CiDiscoveryMethod } from "./onboarding-vocabulary";

/**
 * Competitor discovery (onboarding step 3, PRD C). Bounded, provider-backed and
 * suggestion-only: it returns candidates with the method that found them, how often
 * they were seen and where. A candidate never becomes a company here; the person
 * presses Add. Every search goes through an injected provider so the query count
 * is bounded (at most 8) and logged by the caller.
 */

export const CI_COMPETITOR_DISCOVERY_MAX_QUERIES = 8;
export const CI_COMPETITOR_SUGGESTION_CAP = 30;
export const CI_OWN_SITE_MAX_PAGES = 3;
export const CI_COMPETITOR_DISCOVERY_VERSION = "2.0.0";
/** Candidates the ranking step scores below this are not suggested. */
export const CI_COMPETITOR_MIN_RELEVANCE = 40;

export { CI_DISCOVERY_METHODS, CI_DISCOVERY_METHOD_LABELS, type CiDiscoveryMethod } from "./onboarding-vocabulary";

export interface CiDiscoveryQuery {
  method: CiDiscoveryMethod;
  query: string;
  includeDomains?: string[];
}

export interface CiDiscoverySearchItem {
  title: string;
  url: string;
  content: string;
}

export interface CiCandidateCitation {
  url: string;
  title: string;
  method: CiDiscoveryMethod;
  query?: string;
}

export interface CiCandidateSighting {
  name: string;
  domain: string | null;
  websiteUrl: string | null;
  method: CiDiscoveryMethod;
  citation: CiCandidateCitation;
}

export interface CiCompetitorCandidateDraft {
  name: string;
  normalizedDomain: string;
  websiteUrl: string;
  methods: CiDiscoveryMethod[];
  occurrenceCount: number;
  citations: CiCandidateCitation[];
  /** 0 to 100: how directly this company competes with the own product. Null before ranking. */
  relevanceScore?: number | null;
  /** One sentence on why it competes (or why the score is low). */
  relevanceReason?: string | null;
}

/** What the own product is, read from its own website. Drives category-level searches. */
export interface CiOwnProductProfile {
  category: string | null;
  summary: string | null;
  audience: string | null;
  /** Category-level search phrases without the brand name ("online GIF maker"). */
  searchPhrases: string[];
  /** Well-known direct competitors the profiling step named; verified by search before they are suggested as found. */
  knownCompetitors: Array<{ name: string; domain: string | null; reason: string }>;
  source: "ai" | "site_text" | "none";
}

/** A person's earlier decisions and stated competitors: direction for the next run. */
export interface CiDiscoveryFeedback {
  dismissed: Array<{ name: string; domain: string }>;
  accepted: Array<{ name: string; domain: string }>;
  /** Competitors the person named themselves. */
  seeds: string[];
}

export interface CiRankedCompetitor {
  name: string;
  domain: string | null;
  relevance: number;
  reason: string;
  evidenceUrls: string[];
}

/** A configured business-database provider (Crunchbase-style "similar companies"). None ships today. */
export interface CiBusinessDatabaseProvider {
  id: string;
  similarCompanies(input: { name: string; websiteUrl: string }): Promise<Array<{ name: string; websiteUrl: string; sourceUrl: string }>>;
}

export const REVIEW_SITE_DOMAINS = ["g2.com", "capterra.com", "trustpilot.com", "sourceforge.net"] as const;

/** Hosts that publish about companies but are never a competitor's own site. */
const NON_COMPANY_HOSTS = [
  ...REVIEW_SITE_DOMAINS,
  "getapp.com", "softwareadvice.com", "gartner.com", "trustradius.com", "producthunt.com",
  "alternativeto.net", "saashub.com", "slant.co", "stackshare.io",
  "reddit.com", "quora.com", "wikipedia.org", "youtube.com", "linkedin.com", "facebook.com",
  "x.com", "twitter.com", "medium.com", "forbes.com", "techradar.com", "pcmag.com", "zdnet.com",
  "crunchbase.com", "github.com", "google.com", "apple.com", "play.google.com",
];

const NAME_STOPWORDS = new Set([
  "a", "an", "the", "top", "best", "free", "cheap", "alternative", "alternatives", "competitor", "competitors",
  "compare", "comparison", "comparing", "review", "reviews", "pricing", "price", "features", "feature",
  "software", "tools", "tool", "apps", "app", "vs", "versus", "why", "how", "what", "which", "who", "our",
  "your", "we", "you", "i", "it", "this", "that", "these", "other", "similar", "like", "more", "new",
  "g2", "capterra", "trustpilot", "sourceforge", "guide", "list", "options", "option", "and", "or", "with",
  "to", "for", "of", "in", "on", "by", "is", "are", "products", "product", "companies", "company",
  "users", "user", "teams", "team", "here", "there", "pros", "cons", "overview",
]);

const TRAILING_GENERIC = /\s+(?:alternatives?|competitors?|pricing|reviews?|comparison|features|software|review|plans?)$/i;
const TLD = /\.(?:com|io|ai|app|co|net|org|dev|so|tech)$/i;

export function compactName(value: string) {
  return value.toLowerCase().replace(TLD, "").replace(/[^a-z0-9]/g, "");
}

function hostLabel(domain: string) {
  const parts = domain.split(".");
  return parts.length > 1 ? parts.slice(0, -1).join("") : domain;
}

export function isNonCompanyHost(domain: string) {
  return NON_COMPANY_HOSTS.some((host) => domain === host || domain.endsWith(`.${host}`));
}

function isNameWord(word: string) {
  return /^[A-Z0-9][\w.&'+-]*$/.test(word) || /^[a-z][\w-]*\.(?:com|io|ai|app|co)$/.test(word);
}

/** Turns a raw text fragment into a plausible company name, or null. */
export function cleanCandidateName(raw: string, side: "left" | "right" = "right"): string | null {
  const stripped = raw.replace(/[“”"«»]/g, " ").replace(/\s+/g, " ").trim();
  if (!stripped) return null;
  let words = stripped.split(" ").map((word) => word.replace(/^[([{]+|[)\]},;:!?]+$/g, "").replace(/'s$/, ""));
  // For "… X vs", keep the capitalised run at the end; for "vs Y …", the run at the start.
  if (side === "left") {
    const run: string[] = [];
    for (let index = words.length - 1; index >= 0 && run.length < 4; index -= 1) {
      if (!isNameWord(words[index]) || NAME_STOPWORDS.has(words[index].toLowerCase())) break;
      run.unshift(words[index]);
    }
    words = run;
  } else {
    const run: string[] = [];
    for (const word of words) {
      if (run.length >= 4 || !isNameWord(word) || (NAME_STOPWORDS.has(word.toLowerCase()) && run.length)) break;
      if (NAME_STOPWORDS.has(word.toLowerCase())) continue;
      run.push(word);
    }
    words = run;
  }
  let name = words.join(" ").replace(TRAILING_GENERIC, "").replace(/[.,]+$/, "").trim();
  if (/^\d+$/.test(name) || /^(?:19|20)\d\d$/.test(name)) return null;
  name = name.replace(/\s+(?:19|20)\d\d$/, "");
  if (name.length < 2 || name.length > 40) return null;
  if (NAME_STOPWORDS.has(name.toLowerCase())) return null;
  return name;
}

function listNames(fragment: string) {
  return fragment
    .split(/,|;|\band\b|\bor\b|&(?=\s)|\//)
    .map((part) => cleanCandidateName(part, "right"))
    .filter((name): name is string => Boolean(name))
    .slice(0, 12);
}

/**
 * Deterministic name extraction. Patterns: "X vs Y" (chains included),
 * "alternatives to X: A, B and C", "X alternatives include A, B", and
 * "compare X and Y". The own company is removed from the result.
 */
export function extractCompetitorNames(text: string, ownName: string): string[] {
  const names: string[] = [];
  const own = compactName(ownName);
  for (const line of text.split(/\n|(?<=[.!?])\s+|\s+[|–—]\s+/)) {
    const vsParts = line.split(/\s+(?:vs\.?|VS\.?|Vs\.?|versus|Versus)\s+/);
    if (vsParts.length > 1) {
      vsParts.forEach((part, index) => {
        const name = index === 0 ? cleanCandidateName(part, "left") : cleanCandidateName(part, "right");
        if (name) names.push(name);
        // Middle segments of a chain ("A vs B vs C") also end with a name.
        if (index > 0 && index < vsParts.length - 1) {
          const tail = cleanCandidateName(part, "left");
          if (tail && tail !== name) names.push(tail);
        }
      });
    }
    for (const match of line.matchAll(/(?:[Aa]lternatives?|[Cc]ompetitors?)\s+(?:to|of|for)\s+([^:,;!?]{2,60}?)(?:\s*(?::|\binclude\b|\bare\b|\bsuch as\b)\s*((?:[^.!?]|\.(?=\S)){2,240})|(?=[:,;!?]|\.(?:\s|$)|$))/g)) {
      const subject = cleanCandidateName(match[1], "right");
      if (subject) names.push(subject);
      if (match[2]) names.push(...listNames(match[2]));
    }
    for (const match of line.matchAll(/([^:,;!?]{2,60}?)\s+(?:[Aa]lternatives?|[Cc]ompetitors?)\s*(?::|\binclude\b|\bare\b|\bsuch as\b)\s*((?:[^.!?]|\.(?=\S)){2,240})/g)) {
      names.push(...listNames(match[2]));
      const subject = cleanCandidateName(match[1], "left");
      if (subject) names.push(subject);
    }
    for (const match of line.matchAll(/[Cc]ompar(?:e|es|ing|ison of)\s+([^,.;!?]{2,60}?)\s+(?:and|with|to|against)\s+([^,.;!?]{2,60})/g)) {
      const left = cleanCandidateName(match[1], "right");
      const right = cleanCandidateName(match[2], "right");
      if (left) names.push(left);
      if (right) names.push(right);
    }
  }
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = compactName(name);
    if (!key || key === own || key.length < 2 || seen.has(key)) return false;
    if (REVIEW_SITE_DOMAINS.some((site) => compactName(site) === key)) return false;
    seen.add(key);
    return true;
  });
}

/** True when a host plausibly belongs to a company with this name ("ClickUp" ↔ clickup.com). */
export function domainMatchesName(domain: string, name: string) {
  const label = hostLabel(domain.replace(/^www\./, ""));
  const compact = compactName(name);
  if (!label || !compact) return false;
  if (label === compact) return true;
  const first = compactName(name.split(/\s+/)[0] ?? "");
  return first.length >= 4 && label === first;
}

function homepageOf(url: string) {
  return new URL("/", url).toString();
}

/** Product catalogues and review sites where a category page lists the products in it. */
export const CATALOG_DOMAINS = ["g2.com", "capterra.com", "producthunt.com", "alternativeto.net"] as const;

function decodeBasic(value: string) {
  return value.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
}

/** The text a homepage states about its own product: title, descriptions, headings and the first body copy. */
export function siteProfileText(html: string) {
  const meta = (key: string) => {
    for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
      if (tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() !== key) continue;
      const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
      if (content?.trim()) return decodeBasic(content);
    }
    return null;
  };
  const title = decodeBasic(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") || null;
  const description = meta("og:description") ?? meta("description") ?? meta("twitter:description");
  const headings = [...html.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((match) => decodeBasic(match[1])).filter(Boolean).slice(0, 24);
  const body = decodeBasic(html.replace(/<(script|style|noscript|svg|nav|footer)\b[\s\S]*?<\/\1>/gi, " ")).slice(0, 2_500);
  return { title, description, keywords: meta("keywords"), headings, body };
}
export type CiSiteProfileText = ReturnType<typeof siteProfileText>;

const PHRASE_LEAD = /^(?:the|a|an|your|our|#?1|best|leading|ultimate|free|simple|easy|all[- ]in[- ]one|world'?s?(?: leading| best)?)\s+/i;

function categoryPhrase(value: string | null | undefined, ownName: string) {
  if (!value) return null;
  const brand = new RegExp(ownName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig");
  let phrase = value.replace(brand, " ").split(/[.!?|–—:]| - /).map((part) => part.trim()).filter((part) => part.split(/\s+/).length >= 2)[0] ?? "";
  for (let pass = 0; pass < 3; pass += 1) phrase = phrase.replace(PHRASE_LEAD, "");
  phrase = phrase.replace(/[^\p{L}\p{N}\s&+/-]/gu, " ").replace(/\s+/g, " ").trim();
  const words = phrase.split(" ").slice(0, 8);
  return words.length >= 2 ? words.join(" ").toLowerCase() : null;
}

/**
 * Fallback profile without AI: the tagline in the title, then the meta description, then
 * the first heading. Good enough to search the product category instead of the brand name.
 */
export function deterministicProductProfile(ownName: string, text: CiSiteProfileText | null, description?: string | null): CiOwnProductProfile {
  const tagline = text?.title?.split(/\s+[|–—·:-]\s+/).filter((part) => compactName(part) !== compactName(ownName)).sort((left, right) => right.length - left.length)[0] ?? null;
  const phrases = [categoryPhrase(tagline, ownName), categoryPhrase(text?.description ?? description, ownName), categoryPhrase(text?.headings[0], ownName)]
    .filter((phrase): phrase is string => Boolean(phrase));
  const searchPhrases = [...new Set(phrases)].slice(0, 2);
  return {
    category: searchPhrases[0] ?? null,
    summary: text?.description ?? description ?? null,
    audience: null,
    searchPhrases,
    knownCompetitors: [],
    source: searchPhrases.length ? "site_text" : "none",
  };
}

/**
 * At most 8 queries. Category-level searches come first: an unknown brand name finds
 * nothing useful, while "what the product is" finds the companies it competes with.
 * Competitors the person named are searched next; the brand name comes last.
 */
export function buildCompetitorDiscoveryQueries(ownName: string, profile?: CiOwnProductProfile | null, feedback?: CiDiscoveryFeedback | null): CiDiscoveryQuery[] {
  const own = `"${ownName}"`;
  const phrases = (profile?.searchPhrases ?? []).map((phrase) => phrase.trim()).filter(Boolean).slice(0, 2);
  const seeds = (feedback?.seeds ?? []).map((seed) => seed.trim()).filter(Boolean).slice(0, 2);
  if (!phrases.length && !seeds.length) {
    return [
      { method: "comparison_search", query: `${own} alternatives` },
      { method: "comparison_search", query: `${own} vs` },
      { method: "comparison_search", query: `compare ${own} competitors` },
      { method: "review_site", query: `${own} alternatives`, includeDomains: ["g2.com"] },
      { method: "review_site", query: `${own} alternatives competitors`, includeDomains: ["capterra.com", "sourceforge.net"] },
      { method: "review_site", query: `${own} reviews`, includeDomains: ["trustpilot.com"] },
    ];
  }
  const queries: CiDiscoveryQuery[] = [];
  if (phrases[0]) {
    queries.push(
      { method: "category_search", query: `best ${phrases[0]} tools` },
      { method: "review_site", query: `${phrases[0]} software`, includeDomains: ["g2.com", "capterra.com"] },
      { method: "category_search", query: `${phrases[0]} alternatives`, includeDomains: ["producthunt.com", "alternativeto.net"] },
    );
  }
  for (const seed of seeds) queries.push({ method: "known_competitor", query: `"${seed}" alternatives competitors` });
  if (phrases[1]) queries.push({ method: "category_search", query: `${phrases[1]} software comparison` });
  queries.push(
    { method: "comparison_search", query: `${own} alternatives` },
    { method: "review_site", query: `${own} reviews alternatives`, includeDomains: ["g2.com", "capterra.com", "trustpilot.com", "producthunt.com"] },
  );
  if (phrases[0]) queries.push({ method: "category_search", query: `${phrases[0]} vs` });
  return queries.slice(0, CI_COMPETITOR_DISCOVERY_MAX_QUERIES);
}

const LISTICLE_TITLE = /^\s*(?:the\s+)?(?:top\s+)?\d{1,3}\+?\s+(?:best|top|free|great)|\bbest\b.*\b(?:tools|software|apps|alternatives|platforms)\b|\balternatives\b/i;
const EDITORIAL_PATH = /\/(?:blog|blogs|articles?|news|learn|resources|guides?|insights|posts?|compare|comparison|reviews?|best|top|lists?)(?:\/|$)/i;

/** "1. Canva", "2) Adobe Express": numbered product lists in a search snippet. */
export function extractListedNames(text: string, ownName: string) {
  const own = compactName(ownName);
  const names: string[] = [];
  for (const match of text.matchAll(/(?:^|[\s>])\d{1,2}[.)]\s+([A-Z0-9][\w.&'+-]*(?:\s+(?!\d+[.)])[A-Z][\w.&'+-]*){0,2})/g)) {
    const name = cleanCandidateName(match[1], "right");
    if (name && compactName(name) !== own) names.push(name);
  }
  return [...new Map(names.map((name) => [compactName(name), name])).values()].slice(0, 12);
}

/**
 * A product's own page in a category search ("canva.com/create/gif-maker") is itself a
 * sighting of that product. Editorial pages and listicles are not: they are mined for names.
 */
export function productPageSighting(item: CiDiscoverySearchItem, ownDomain: string | null): { name: string; domain: string; websiteUrl: string } | null {
  let url: URL;
  try {
    url = new URL(normalizePublicUrl(item.url));
  } catch {
    return null;
  }
  const domain = normalizedOrganisationDomain(url.toString());
  if (!domain || domain === ownDomain || isNonCompanyHost(domain)) return null;
  if (EDITORIAL_PATH.test(url.pathname) || LISTICLE_TITLE.test(item.title)) return null;
  if (url.pathname.split("/").filter(Boolean).length > 3) return null;
  const label = hostLabel(domain.split(".").slice(-2).join("."));
  const brand = item.title.split(/\s+[|–—·:-]\s+/).map((part) => part.trim()).find((part) => compactName(part) === label)
    ?? item.title.split(/\s+/).find((word) => compactName(word) === label);
  return { name: brand ?? label.charAt(0).toUpperCase() + label.slice(1), domain, websiteUrl: homepageOf(url.toString()) };
}

/** Sightings from one batch of search results. Result hosts become websites only when they match the name. */
export function sightingsFromSearchItems(input: {
  items: CiDiscoverySearchItem[];
  method: CiDiscoveryMethod;
  query?: string;
  ownName: string;
  ownDomain: string | null;
}): CiCandidateSighting[] {
  const sightings: CiCandidateSighting[] = [];
  for (const item of input.items) {
    let url: string;
    try {
      url = normalizePublicUrl(item.url);
    } catch {
      continue;
    }
    const host = normalizedOrganisationDomain(url);
    const method: CiDiscoveryMethod = host && REVIEW_SITE_DOMAINS.some((site) => host === site || host.endsWith(`.${site}`))
      ? "review_site"
      : input.method;
    const text = `${item.title}\n${item.content}`;
    const names = [...new Map([...extractCompetitorNames(text, input.ownName), ...extractListedNames(text, input.ownName)].map((name) => [compactName(name), name])).values()];
    // In a category search the product's own page is the sighting; brand searches only return pages about the brand.
    const page = input.method === "category_search" ? productPageSighting(item, input.ownDomain) : null;
    if (page && compactName(page.name) !== compactName(input.ownName)) {
      sightings.push({
        ...page,
        method,
        citation: { url, title: item.title.slice(0, 200) || page.domain, method, ...(input.query ? { query: input.query } : {}) },
      });
    }
    for (const name of names) {
      if (page && compactName(page.name) === compactName(name)) continue;
      const ownsHost = host && !isNonCompanyHost(host) && host !== input.ownDomain && domainMatchesName(host, name);
      sightings.push({
        name,
        domain: ownsHost ? host : null,
        websiteUrl: ownsHost ? homepageOf(url) : null,
        method,
        citation: { url, title: item.title.slice(0, 200) || (host ?? url), method, ...(input.query ? { query: input.query } : {}) },
      });
    }
  }
  return sightings;
}

/** Fills in a website for name-only sightings from hosts already seen in this run. */
export function resolveSightingDomains(sightings: CiCandidateSighting[], knownUrls: string[], ownDomain: string | null) {
  const hosts = new Map<string, string>();
  for (const url of knownUrls) {
    try {
      const domain = normalizedOrganisationDomain(url);
      if (domain && domain !== ownDomain && !isNonCompanyHost(domain) && !hosts.has(domain)) hosts.set(domain, homepageOf(normalizePublicUrl(url)));
    } catch {
      continue;
    }
  }
  const byName = new Map<string, { domain: string; websiteUrl: string }>();
  for (const sighting of sightings) {
    if (sighting.domain && sighting.websiteUrl) byName.set(compactName(sighting.name), { domain: sighting.domain, websiteUrl: sighting.websiteUrl });
  }
  return sightings.map((sighting) => {
    if (sighting.domain) return sighting;
    const known = byName.get(compactName(sighting.name));
    if (known) return { ...sighting, ...known };
    for (const [domain, websiteUrl] of hosts) {
      if (domainMatchesName(domain, sighting.name)) return { ...sighting, domain, websiteUrl };
    }
    return sighting;
  });
}

/** Deduplicates by normalized domain. Corroboration is the number of distinct methods. */
export function mergeCandidateSightings(sightings: CiCandidateSighting[], ownDomain: string | null) {
  const groups = new Map<string, CiCandidateSighting[]>();
  const unresolved = new Map<string, { name: string; occurrences: number }>();
  for (const sighting of sightings) {
    const domain = sighting.domain?.replace(/^www\./, "").toLowerCase() ?? null;
    if (!domain || !sighting.websiteUrl) {
      const key = compactName(sighting.name);
      const entry = unresolved.get(key) ?? { name: sighting.name, occurrences: 0 };
      entry.occurrences += 1;
      unresolved.set(key, entry);
      continue;
    }
    if (domain === ownDomain || ownDomain && domain.endsWith(`.${ownDomain}`) || isNonCompanyHost(domain)) continue;
    groups.set(domain, [...(groups.get(domain) ?? []), { ...sighting, domain }]);
  }
  const candidates = [...groups.entries()].map(([domain, items]): CiCompetitorCandidateDraft => {
    const nameCounts = new Map<string, number>();
    for (const item of items) nameCounts.set(item.name, (nameCounts.get(item.name) ?? 0) + 1);
    const name = [...nameCounts.entries()].sort((left, right) => right[1] - left[1] || left[0].length - right[0].length)[0][0];
    const methods = CI_DISCOVERY_METHODS.filter((method) => items.some((item) => item.method === method));
    const citations = [...new Map(items.map((item) => [item.citation.url, item.citation])).values()].slice(0, 8);
    return {
      name,
      normalizedDomain: domain,
      websiteUrl: items.find((item) => item.websiteUrl)!.websiteUrl!,
      methods,
      occurrenceCount: items.length,
      citations,
    };
  });
  for (const key of [...unresolved.keys()]) {
    if (candidates.some((candidate) => compactName(candidate.name) === key)) unresolved.delete(key);
  }
  return {
    candidates: rankCandidates(candidates),
    unresolved: [...unresolved.values()].sort((left, right) => right.occurrences - left.occurrences || left.name.localeCompare(right.name)),
  };
}

export function rankCandidates<T extends Pick<CiCompetitorCandidateDraft, "methods" | "occurrenceCount" | "name"> & { relevanceScore?: number | null }>(candidates: T[]) {
  return [...candidates].sort((left, right) =>
    (right.relevanceScore ?? -1) - (left.relevanceScore ?? -1)
    || right.methods.length - left.methods.length
    || right.occurrenceCount - left.occurrenceCount
    || left.name.localeCompare(right.name));
}

const STRONG_METHODS: readonly CiDiscoveryMethod[] = ["category_search", "own_site", "known_competitor", "business_database"];

/**
 * Relevance without the AI ranking step: corroboration, how the candidate was found, and
 * the person's dismissals. A candidate seen only on pages that also produced a dismissed
 * candidate inherits part of that "no".
 */
export function deterministicRelevance(
  candidate: Pick<CiCompetitorCandidateDraft, "methods" | "occurrenceCount" | "citations">,
  dismissedCitationUrls: ReadonlySet<string> = new Set(),
) {
  let score = 30 + Math.min(36, candidate.methods.length * 12) + Math.min(15, candidate.occurrenceCount * 3);
  if (candidate.methods.some((method) => STRONG_METHODS.includes(method))) score += 12;
  if (candidate.methods.length === 1 && candidate.methods[0] === "ai_suggestion") score -= 10;
  const urls = candidate.citations.map((citation) => citation.url);
  if (urls.length && dismissedCitationUrls.size) {
    const shared = urls.filter((url) => dismissedCitationUrls.has(url)).length;
    if (shared === urls.length) score -= 30;
    else if (shared) score -= 10;
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

/** Same-domain links on the own site that look like comparison or alternative pages. */
export function ownSiteComparisonLinks(html: string, baseUrl: string, limit = CI_OWN_SITE_MAX_PAGES) {
  const base = new URL(normalizePublicUrl(baseUrl));
  const links: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const href = match[1] ?? match[2] ?? match[3];
    if (!href) continue;
    try {
      const url = new URL(href, base);
      if (url.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "")) continue;
      if (!/(?:^|[/_-])(compare|comparison|vs|versus|alternatives?)(?:[/_.-]|$)/i.test(url.pathname)) continue;
      links.push(normalizePublicUrl(url.toString()));
    } catch {
      continue;
    }
  }
  return [...new Set(links)].slice(0, limit);
}

function externalLinks(html: string, baseUrl: string) {
  const base = new URL(baseUrl);
  const urls: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    try {
      const url = new URL(match[1] ?? match[2] ?? "", base);
      if (/^https?:$/.test(url.protocol) && url.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "")) urls.push(url.toString());
    } catch {
      continue;
    }
  }
  return urls.slice(0, 200);
}

function pageText(html: string) {
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const headings = [...html.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((match) => match[1]).slice(0, 20);
  return [title, ...headings].map((value) => value.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim()).join("\n");
}

export interface CiDiscoverySearchProvider {
  id: string;
  /** Runs as many of the queries as the budget allows; reports how many provider queries it spent. */
  run(queries: CiDiscoveryQuery[], budget: number): Promise<{
    batches: Array<{ query: CiDiscoveryQuery; items: CiDiscoverySearchItem[] }>;
    queriesRun: number;
  }>;
}

export interface CiCompetitorDiscoveryDependencies {
  search: CiDiscoverySearchProvider | null;
  /** Name → official website lookup (recognition.ts); one provider query per call. */
  recognize?: ((name: string) => Promise<CiRecognitionResult>) | null;
  /** Bounded collector page fetch for own-site mining. */
  fetchPage?: ((url: string) => Promise<{ finalUrl: string; html: string }>) | null;
  businessDatabase?: CiBusinessDatabaseProvider | null;
  /** AI: what the product is, who it is for, and category search phrases. Null result falls back to the site text. */
  profile?: ((input: { name: string; websiteUrl: string | null; description: string | null; site: CiSiteProfileText | null; seeds: string[] }) => Promise<CiOwnProductProfile | null>) | null;
  /** AI: which of the found companies compete directly, with a 0-to-100 relevance and one reason each. */
  rank?: ((input: {
    own: { name: string; domain: string | null };
    profile: CiOwnProductProfile;
    results: Array<{ title: string; url: string; snippet: string }>;
    candidates: Array<{ name: string; domain: string | null; occurrences: number }>;
    feedback: CiDiscoveryFeedback;
  }) => Promise<CiRankedCompetitor[] | null>) | null;
  maxQueries?: number;
}

export interface CiCompetitorDiscoveryRun {
  candidates: CiCompetitorCandidateDraft[];
  unresolved: Array<{ name: string; occurrences: number }>;
  queries: string[];
  queryCount: number;
  pagesFetched: number;
  providerId: string | null;
  methodsRun: CiDiscoveryMethod[];
  methodsSkipped: Array<{ method: CiDiscoveryMethod; reason: string }>;
  profile: CiOwnProductProfile;
  /** True when the AI ranking step scored the candidates; false when scores are the deterministic fallback. */
  ranked: boolean;
}

const EMPTY_FEEDBACK: CiDiscoveryFeedback = { dismissed: [], accepted: [], seeds: [] };

export async function discoverCompetitors(
  own: { name: string; websiteUrl: string | null; description?: string | null },
  dependencies: CiCompetitorDiscoveryDependencies,
  context: { feedback?: CiDiscoveryFeedback | null; dismissedCitationUrls?: string[] } = {},
): Promise<CiCompetitorDiscoveryRun> {
  const maxQueries = Math.min(CI_COMPETITOR_DISCOVERY_MAX_QUERIES, Math.max(0, dependencies.maxQueries ?? CI_COMPETITOR_DISCOVERY_MAX_QUERIES));
  const feedback = context.feedback ?? EMPTY_FEEDBACK;
  const ownDomain = own.websiteUrl ? normalizedOrganisationDomain(own.websiteUrl) : null;
  const sightings: CiCandidateSighting[] = [];
  const knownUrls: string[] = [];
  const queries: string[] = [];
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const methodsRun = new Set<CiDiscoveryMethod>();
  const methodsSkipped: CiCompetitorDiscoveryRun["methodsSkipped"] = [];
  let queryCount = 0;
  let pagesFetched = 0;

  // 1. The own website: what the product is, plus its compare and alternative pages.
  let site: CiSiteProfileText | null = null;
  if (dependencies.fetchPage && own.websiteUrl) {
    try {
      const homepage = await dependencies.fetchPage(own.websiteUrl);
      pagesFetched += 1;
      site = siteProfileText(homepage.html);
      const links = ownSiteComparisonLinks(homepage.html, homepage.finalUrl || own.websiteUrl);
      methodsRun.add("own_site");
      for (const link of links) {
        try {
          const page = await dependencies.fetchPage(link);
          pagesFetched += 1;
          const external = externalLinks(page.html, page.finalUrl || link);
          knownUrls.push(...external);
          const title = page.html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() ?? link;
          const names = extractCompetitorNames(pageText(page.html), own.name);
          for (const name of names) {
            const match = external.find((url) => {
              const domain = normalizedOrganisationDomain(url);
              return domain ? domainMatchesName(domain, name) : false;
            });
            sightings.push({
              name,
              domain: match ? normalizedOrganisationDomain(match) : null,
              websiteUrl: match ? homepageOf(match) : null,
              method: "own_site",
              citation: { url: page.finalUrl || link, title: title.slice(0, 200), method: "own_site" },
            });
          }
        } catch {
          continue;
        }
      }
    } catch {
      methodsSkipped.push({ method: "own_site", reason: "Your homepage could not be read." });
    }
  }

  // 2. What the product is. AI when available; otherwise the tagline and description the site states.
  let profile: CiOwnProductProfile | null = null;
  if (dependencies.profile) {
    profile = await dependencies.profile({ name: own.name, websiteUrl: own.websiteUrl, description: own.description ?? null, site, seeds: feedback.seeds }).catch(() => null);
  }
  const fallbackProfile = deterministicProductProfile(own.name, site, own.description);
  if (!profile || !profile.searchPhrases.length) {
    profile = { ...fallbackProfile, knownCompetitors: profile?.knownCompetitors ?? [], summary: profile?.summary ?? fallbackProfile.summary, audience: profile?.audience ?? null };
  }

  // 3. Category, review-site and comparison searches through the configured search provider.
  if (dependencies.search) {
    const planned = buildCompetitorDiscoveryQueries(own.name, profile, feedback);
    // Keep two lookups in reserve: a competitor named without a website is worth more than an eighth search.
    const searchBudget = dependencies.recognize && maxQueries > 4 ? maxQueries - 2 : maxQueries;
    const result = await dependencies.search.run(planned, searchBudget);
    queryCount += Math.min(result.queriesRun, maxQueries);
    for (const batch of result.batches) {
      queries.push(batch.query.query);
      methodsRun.add(batch.query.method);
      knownUrls.push(...batch.items.map((item) => item.url));
      results.push(...batch.items.map((item) => ({ title: item.title.slice(0, 160), url: item.url, snippet: item.content.slice(0, 400) })));
      sightings.push(...sightingsFromSearchItems({ items: batch.items, method: batch.query.method, query: batch.query.query, ownName: own.name, ownDomain }));
    }
  } else {
    methodsSkipped.push(
      { method: "category_search", reason: "No search provider is configured." },
      { method: "comparison_search", reason: "No search provider is configured." },
      { method: "review_site", reason: "No search provider is configured." },
    );
  }

  // 4. Business database: only when a provider is configured; skipped silently otherwise.
  if (dependencies.businessDatabase && own.websiteUrl && queryCount < maxQueries) {
    try {
      const similar = await dependencies.businessDatabase.similarCompanies({ name: own.name, websiteUrl: own.websiteUrl });
      queryCount += 1;
      methodsRun.add("business_database");
      for (const item of similar.slice(0, 20)) {
        try {
          const websiteUrl = homepageOf(normalizePublicUrl(item.websiteUrl));
          sightings.push({
            name: item.name.trim().slice(0, 80),
            domain: normalizedOrganisationDomain(websiteUrl),
            websiteUrl,
            method: "business_database",
            citation: { url: item.sourceUrl, title: `${dependencies.businessDatabase.id}: similar to ${own.name}`, method: "business_database" },
          });
        } catch {
          continue;
        }
      }
    } catch {
      methodsSkipped.push({ method: "business_database", reason: "The business database did not answer." });
    }
  }

  // 5. Competitors the profiling step or the person named: suggestions to verify, never facts.
  const named = [
    ...profile.knownCompetitors.map((item) => ({ ...item, method: "ai_suggestion" as const })),
    ...feedback.seeds.map((seed) => ({ name: seed, domain: null, reason: "You named this competitor.", method: "known_competitor" as const })),
  ];
  for (const item of named.slice(0, 14)) {
    const name = item.name.trim().slice(0, 80);
    if (!name || compactName(name) === compactName(own.name)) continue;
    let domain: string | null = null;
    try {
      domain = item.domain ? normalizedOrganisationDomain(normalizePublicUrl(/^https?:/i.test(item.domain) ? item.domain : `https://${item.domain}`)) : null;
    } catch {
      domain = null;
    }
    // A model can misremember a website; only a host that matches the name is trusted without a lookup.
    const trusted = domain && domainMatchesName(domain, name) && !isNonCompanyHost(domain) ? domain : null;
    sightings.push({
      name,
      domain: trusted,
      websiteUrl: trusted ? `https://${trusted}/` : null,
      method: item.method,
      citation: { url: own.websiteUrl ?? `https://${ownDomain ?? "example.com"}/`, title: item.reason.slice(0, 200) || `Named as a competitor of ${own.name}`, method: item.method },
    });
  }

  let resolved = resolveSightingDomains(sightings, knownUrls, ownDomain);
  let merged = mergeCandidateSightings(resolved, ownDomain);

  // 6. AI ranking: which of these compete directly. It may also name a company the snippets list but the patterns missed.
  let ranking: CiRankedCompetitor[] | null = null;
  if (dependencies.rank && (merged.candidates.length || merged.unresolved.length || results.length)) {
    ranking = await dependencies.rank({
      own: { name: own.name, domain: ownDomain },
      profile,
      results: results.slice(0, 40),
      candidates: [
        ...merged.candidates.map((candidate) => ({ name: candidate.name, domain: candidate.normalizedDomain, occurrences: candidate.occurrenceCount })),
        ...merged.unresolved.slice(0, 15).map((entry) => ({ name: entry.name, domain: null, occurrences: entry.occurrences })),
      ].slice(0, 45),
      feedback,
    }).catch(() => null);
  }
  const relevanceByKey = new Map<string, { relevance: number; reason: string }>();
  if (ranking) {
    const resultUrls = new Map(results.map((result) => [result.url, result]));
    for (const item of ranking.slice(0, 25)) {
      const name = item.name.trim().slice(0, 80);
      if (!name || compactName(name) === compactName(own.name)) continue;
      const relevance = Math.max(0, Math.min(100, Math.round(Number(item.relevance) || 0)));
      const verdict = { relevance, reason: item.reason.trim().slice(0, 240) };
      relevanceByKey.set(compactName(name), verdict);
      let domain: string | null = null;
      try {
        domain = item.domain ? normalizedOrganisationDomain(normalizePublicUrl(/^https?:/i.test(item.domain) ? item.domain : `https://${item.domain}`)) : null;
      } catch {
        domain = null;
      }
      if (domain) relevanceByKey.set(domain, verdict);
      const known = merged.candidates.some((candidate) => candidate.normalizedDomain === domain || compactName(candidate.name) === compactName(name));
      if (known || relevance < CI_COMPETITOR_MIN_RELEVANCE) continue;
      const evidence = item.evidenceUrls.map((url) => resultUrls.get(url)).filter((result): result is NonNullable<typeof result> => Boolean(result)).slice(0, 3);
      const trusted = domain && domain !== ownDomain && !isNonCompanyHost(domain) && (domainMatchesName(domain, name) || knownUrls.some((url) => normalizedOrganisationDomain(url) === domain)) ? domain : null;
      const method: CiDiscoveryMethod = evidence.length ? "category_search" : "ai_suggestion";
      for (const citation of evidence.length ? evidence : [null]) {
        resolved.push({
          name,
          domain: trusted,
          websiteUrl: trusted ? `https://${trusted}/` : null,
          method,
          citation: citation
            ? { url: citation.url, title: citation.title || citation.url, method }
            : { url: own.websiteUrl ?? `https://${ownDomain ?? "example.com"}/`, title: verdict.reason || `Suggested as a competitor of ${own.name}`, method },
        });
      }
    }
    resolved = resolveSightingDomains(resolved, knownUrls, ownDomain);
    merged = mergeCandidateSightings(resolved, ownDomain);
  }

  // 7. Remaining budget: look up websites for names without one. Ranked names first, then names seen at least twice.
  if (dependencies.recognize && queryCount < maxQueries) {
    const wanted = merged.unresolved
      .map((entry) => ({ ...entry, relevance: relevanceByKey.get(compactName(entry.name))?.relevance ?? null, named: named.some((item) => compactName(item.name) === compactName(entry.name)) }))
      .filter((entry) => entry.relevance != null ? entry.relevance >= CI_COMPETITOR_MIN_RELEVANCE : entry.named || entry.occurrences >= 2)
      .sort((left, right) => Number(right.named) - Number(left.named) || (right.relevance ?? 0) - (left.relevance ?? 0) || right.occurrences - left.occurrences);
    for (const entry of wanted) {
      if (queryCount >= maxQueries) break;
      queryCount += 1;
      queries.push(`recognize: ${entry.name}`);
      const recognition = await dependencies.recognize(entry.name).catch(() => null);
      const match = recognition?.candidates.find((candidate) => domainMatchesName(candidate.domain, entry.name) && candidate.confidence >= 60);
      if (!match) continue;
      resolved = resolved.map((sighting) => compactName(sighting.name) === compactName(entry.name) && !sighting.domain
        ? { ...sighting, domain: match.domain, websiteUrl: match.officialWebsite }
        : sighting);
    }
    merged = mergeCandidateSightings(resolved, ownDomain);
  }

  // 8. Score, apply the person's dismissals, and keep only plausible competitors.
  const dismissedDomains = new Set(feedback.dismissed.map((item) => item.domain));
  const dismissedCitations = new Set(context.dismissedCitationUrls ?? []);
  const scored = merged.candidates.map((candidate): CiCompetitorCandidateDraft => {
    const verdict = relevanceByKey.get(candidate.normalizedDomain) ?? relevanceByKey.get(compactName(candidate.name));
    const fallback = deterministicRelevance(candidate, dismissedCitations);
    if (verdict) return { ...candidate, relevanceScore: verdict.relevance, relevanceReason: verdict.reason || null };
    // The ranking step saw this candidate and did not list it as a competitor.
    if (ranking) return { ...candidate, relevanceScore: Math.min(fallback, CI_COMPETITOR_MIN_RELEVANCE - 5), relevanceReason: "Mentioned in search results, but not confirmed as a direct competitor." };
    return { ...candidate, relevanceScore: fallback, relevanceReason: null };
  });
  const candidates = rankCandidates(scored.filter((candidate) =>
    !dismissedDomains.has(candidate.normalizedDomain) && (candidate.relevanceScore ?? 0) >= CI_COMPETITOR_MIN_RELEVANCE));

  return {
    candidates,
    unresolved: merged.unresolved.slice(0, 10),
    queries,
    queryCount,
    pagesFetched,
    providerId: dependencies.search?.id ?? null,
    methodsRun: CI_DISCOVERY_METHODS.filter((method) => methodsRun.has(method) || candidates.some((candidate) => candidate.methods.includes(method))),
    methodsSkipped,
    profile,
    ranked: Boolean(ranking),
  };
}
