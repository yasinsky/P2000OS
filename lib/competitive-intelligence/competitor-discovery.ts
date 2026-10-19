import type { CiRecognitionResult } from "./recognition";
import { normalizedOrganisationDomain } from "./recognition";
import { normalizePublicUrl } from "./validation";

/**
 * Competitor discovery (onboarding step 3, PRD C). Bounded, provider-backed and
 * suggestion-only: it returns candidates with the method that found them, how often
 * they were seen and where. A candidate never becomes a company here; the person
 * presses Add. Every search goes through an injected provider so the query count
 * is bounded (at most 8) and logged by the caller.
 */

export const CI_COMPETITOR_DISCOVERY_MAX_QUERIES = 8;
export const CI_COMPETITOR_SUGGESTION_CAP = 15;
export const CI_OWN_SITE_MAX_PAGES = 3;
export const CI_COMPETITOR_DISCOVERY_VERSION = "1.0.0";

export const CI_DISCOVERY_METHODS = [
  "comparison_search",
  "review_site",
  "own_site",
  "business_database",
] as const;
export type CiDiscoveryMethod = (typeof CI_DISCOVERY_METHODS)[number];

export const CI_DISCOVERY_METHOD_LABELS: Record<CiDiscoveryMethod, string> = {
  comparison_search: "Comparison search",
  review_site: "Review sites",
  own_site: "Your website",
  business_database: "Business database",
};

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

export function buildCompetitorDiscoveryQueries(ownName: string): CiDiscoveryQuery[] {
  const own = `"${ownName}"`;
  return [
    { method: "comparison_search", query: `${own} alternatives` },
    { method: "comparison_search", query: `${own} vs` },
    { method: "comparison_search", query: `compare ${own} competitors` },
    { method: "review_site", query: `${own} alternatives`, includeDomains: ["g2.com"] },
    { method: "review_site", query: `${own} alternatives competitors`, includeDomains: ["capterra.com", "sourceforge.net"] },
    { method: "review_site", query: `${own} reviews`, includeDomains: ["trustpilot.com"] },
  ];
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
    const names = extractCompetitorNames(`${item.title}\n${item.content}`, input.ownName);
    for (const name of names) {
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

export function rankCandidates<T extends Pick<CiCompetitorCandidateDraft, "methods" | "occurrenceCount" | "name">>(candidates: T[]) {
  return [...candidates].sort((left, right) =>
    right.methods.length - left.methods.length
    || right.occurrenceCount - left.occurrenceCount
    || left.name.localeCompare(right.name));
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
}

export async function discoverCompetitors(
  own: { name: string; websiteUrl: string | null },
  dependencies: CiCompetitorDiscoveryDependencies,
): Promise<CiCompetitorDiscoveryRun> {
  const maxQueries = Math.min(CI_COMPETITOR_DISCOVERY_MAX_QUERIES, Math.max(0, dependencies.maxQueries ?? CI_COMPETITOR_DISCOVERY_MAX_QUERIES));
  const ownDomain = own.websiteUrl ? normalizedOrganisationDomain(own.websiteUrl) : null;
  const sightings: CiCandidateSighting[] = [];
  const knownUrls: string[] = [];
  const queries: string[] = [];
  const methodsRun = new Set<CiDiscoveryMethod>();
  const methodsSkipped: CiCompetitorDiscoveryRun["methodsSkipped"] = [];
  let queryCount = 0;
  let pagesFetched = 0;

  // 1. Review-site and comparison mining through the configured search provider.
  if (dependencies.search) {
    const planned = buildCompetitorDiscoveryQueries(own.name);
    const result = await dependencies.search.run(planned, maxQueries);
    queryCount += Math.min(result.queriesRun, maxQueries);
    for (const batch of result.batches) {
      queries.push(batch.query.query);
      methodsRun.add(batch.query.method);
      knownUrls.push(...batch.items.map((item) => item.url));
      sightings.push(...sightingsFromSearchItems({ items: batch.items, method: batch.query.method, query: batch.query.query, ownName: own.name, ownDomain }));
    }
  } else {
    methodsSkipped.push(
      { method: "comparison_search", reason: "No search provider is configured." },
      { method: "review_site", reason: "No search provider is configured." },
    );
  }

  // 2. Business database: only when a provider is configured; skipped silently otherwise.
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

  // 3. Own-site mining: the own company's comparison and alternative pages.
  if (dependencies.fetchPage && own.websiteUrl) {
    try {
      const homepage = await dependencies.fetchPage(own.websiteUrl);
      pagesFetched += 1;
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

  let resolved = resolveSightingDomains(sightings, knownUrls, ownDomain);
  let merged = mergeCandidateSightings(resolved, ownDomain);

  // 4. Remaining budget: look up websites for names seen at least twice, most-seen first.
  if (dependencies.recognize && queryCount < maxQueries) {
    for (const entry of merged.unresolved.filter((item) => item.occurrences >= 2)) {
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

  return {
    candidates: merged.candidates,
    unresolved: merged.unresolved.slice(0, 10),
    queries,
    queryCount,
    pagesFetched,
    providerId: dependencies.search?.id ?? null,
    methodsRun: CI_DISCOVERY_METHODS.filter((method) => methodsRun.has(method)),
    methodsSkipped,
  };
}
