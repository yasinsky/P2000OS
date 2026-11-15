import type {
  CiOrganisationCategory,
  CiOrganisationRelationship,
  CiOrganisationUpdateSource,
} from "./types";
import {
  boundedText,
  normalizePublicUrl,
  slugifyCompany,
} from "./validation";
import { runTavilySearch, type TavilySearchResult } from "./tavily-discovery";
import { registrableDomain } from "./doc-discovery/domain";
import type { UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { providerKey } from "../credentials/runtime";

const MAX_RECOGNITION_RESULTS = 8;
const MAX_HOMEPAGE_BYTES = 600_000;
const blockedCandidateHosts = new Set([
  "facebook.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "wikipedia.org",
  "youtube.com",
]);

export interface CiRecognitionCandidate {
  id: string;
  name: string;
  officialWebsite: string;
  domain: string;
  logoUrl: string | null;
  description: string | null;
  location: string | null;
  organisationType: string | null;
  relationships: CiOrganisationRelationship[];
  updateSources: CiOrganisationUpdateSource[];
  confidence: number;
  sourceUrls: string[];
}

export interface CiRecognitionResult {
  state: "matched" | "ambiguous" | "no_match" | "failed";
  candidates: CiRecognitionCandidate[];
  message: string;
}

export function recognizedOrganisationDefaults(
  input: Record<string, unknown>,
  now: string,
) {
  const category: CiOrganisationCategory = input.category === "industry_governance"
    ? "industry_governance"
    : input.category === "competitor" || input.category == null
      ? "competitor"
      : (() => { throw new Error("Choose a valid organisation category."); })();
  const websiteRaw = boundedText(input.websiteUrl, "Official website", { max: 2_000 });
  if (!websiteRaw || input.recognitionState !== "confirmed") {
    throw new Error("Confirm the organisation and its official website before saving.");
  }
  const logoRaw = boundedText(input.logoUrl, "Logo URL", { max: 2_000 });
  return {
    category,
    websiteValidatedAt: now,
    logoUrl: logoRaw ? normalizePublicUrl(logoRaw) : null,
    logoSource: logoRaw ? "automatic" as const : null,
    logoUpdatedAt: logoRaw ? now : null,
    recognitionState: "confirmed" as const,
    scanState: "unscanned" as const,
  };
}

type RecognitionSearchResult = TavilySearchResult;

function normalizedHost(hostname: string) {
  return hostname.toLowerCase().replace(/^www\./, "");
}

export function normalizedOrganisationDomain(value: string | null | undefined) {
  if (!value) return null;
  try {
    return normalizedHost(new URL(normalizePublicUrl(value)).hostname);
  } catch {
    return null;
  }
}

function htmlAttribute(tag: string, name: string) {
  return tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i"))?.[1] ?? null;
}

export function discoverLogoFromHtml(html: string, officialWebsite: string) {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  const ranked = links
    .map((tag) => ({ rel: htmlAttribute(tag, "rel") ?? "", href: htmlAttribute(tag, "href") }))
    .filter((item): item is { rel: string; href: string } => Boolean(item.href) && /(?:icon|apple-touch-icon)/i.test(item.rel))
    .sort((a, b) => {
      const score = (value: string) =>
        /apple-touch-icon/i.test(value) ? 3 : /shortcut icon/i.test(value) ? 2 : 1;
      return score(b.rel) - score(a.rel);
    });
  for (const item of ranked) {
    try {
      return normalizePublicUrl(new URL(item.href, officialWebsite).toString());
    } catch {
      continue;
    }
  }
  try {
    return normalizePublicUrl(new URL("/favicon.ico", officialWebsite).toString());
  } catch {
    return null;
  }
}

function pageIdentity(html: string) {
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    ?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() ?? null;
  const descriptionTag = (html.match(/<meta\b[^>]*>/gi) ?? []).find((tag) =>
    /(?:name|property)\s*=\s*["'](?:description|og:description)["']/i.test(tag)
  );
  return {
    title,
    description: descriptionTag ? htmlAttribute(descriptionTag, "content") : null,
  };
}

export async function inspectOfficialWebsite(
  officialWebsite: string,
  fetcher: typeof fetch = fetch,
) {
  const website = normalizePublicUrl(officialWebsite);
  try {
    const response = await fetcher(website, {
      headers: { accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
    });
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (!response.ok || !contentType.includes("text/html") || contentLength > MAX_HOMEPAGE_BYTES) {
      return { website, title: null, description: null, logoUrl: null };
    }
    const html = (await response.text()).slice(0, MAX_HOMEPAGE_BYTES);
    const identity = pageIdentity(html);
    return {
      website: normalizePublicUrl(response.url || website),
      ...identity,
      logoUrl: discoverLogoFromHtml(html, response.url || website),
    };
  } catch {
    return { website, title: null, description: null, logoUrl: null };
  }
}

function sourceTypeForUrl(url: string, context = "") {
  const path = new URL(url).pathname.toLowerCase();
  const signal = `${path} ${context}`.toLowerCase();
  if (/consult/.test(signal)) return "consultations";
  if (/standard|guidance|guideline|technical|schema/.test(signal)) return "standards_guidance";
  if (/publication|report|document|library/.test(signal)) return "publications";
  if (/event|calendar|deadline/.test(signal)) return "events_deadlines";
  if (/regulat|supervis|rule|policy/.test(signal)) return "regulatory_updates";
  if (/news|press|announcement|update|newsletter/.test(signal)) return "news_announcements";
  return null;
}

export function extractGovernanceMetadata(
  text: string,
  sourceUrls: string[],
  checkedAt: string,
) {
  const sentences = text.split(/(?<=[.!?])\s+/).map((value) => value.trim()).filter(Boolean);
  const relationshipPattern = /\b(member of|affiliated with|part of|established by|under the authority of|national bod(?:y|ies)|regional branch|local representative|member organisation|member organization)\b/i;
  const relationships: CiOrganisationRelationship[] = [];
  for (const sentence of sentences) {
    const match = sentence.match(relationshipPattern);
    if (!match) continue;
    const name = sentence
      .replace(/^.*?\b(?:member of|affiliated with|part of|established by|under the authority of)\b\s*/i, "")
      .replace(/[.;].*$/, "").trim().slice(0, 160);
    if (!name || name.length < 2) continue;
    relationships.push({
      name,
      relationshipType: match[1].toLowerCase().replace(/\s+/g, "_"),
      officialUrl: null,
      sourceUrl: sourceUrls[0] ?? "",
      checkedAt,
            verificationState: "needs_review",
      confidence: 60,
    });
    if (relationships.length === 8) break;
  }
  const updateSources: CiOrganisationUpdateSource[] = [];
  for (const url of sourceUrls) {
    const sourceType = sourceTypeForUrl(url, text);
    if (!sourceType) continue;
    updateSources.push({
      label: sourceType.replaceAll("_", " "),
      sourceType,
      url,
      checkedAt,
    });
  }
  return {
    relationships,
    updateSources: [...new Map(updateSources.map((item) => [item.url, item])).values()].slice(0, 12),
  };
}

/** Hosts where each subdomain is a different organisation, so the subdomain is the identity. */
const MULTI_TENANT_HOSTS = new Set([
  "github.io", "substack.com", "wordpress.com", "blogspot.com", "notion.site", "webflow.io",
  "vercel.app", "netlify.app", "herokuapp.com", "pages.dev", "web.app", "wixsite.com", "myshopify.com",
]);

/** The organisation-level domain of a host: careers.acme.com → acme.com; acme.github.io stays. */
function organisationDomain(host: string) {
  const registrable = registrableDomain(host);
  return MULTI_TENANT_HOSTS.has(registrable) ? host : registrable;
}

function compact(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export type CiNameDomainMatch = "exact" | "partial" | "none";

/** How well a domain's own label matches the searched name ("Oneflow" ↔ oneflow.com). */
export function nameDomainMatch(name: string, domain: string): CiNameDomainMatch {
  const registrable = registrableDomain(domain);
  const label = compact(MULTI_TENANT_HOSTS.has(registrable) ? domain.split(".")[0] ?? "" : registrable.split(".")[0] ?? "");
  const full = compact(name);
  const first = compact(name.trim().split(/\s+/)[0] ?? "");
  if (!label || !full) return "none";
  if (label === full || (first.length >= 4 && label === first)) return "exact";
  if (full.length >= 4 && label.includes(full)) return "partial";
  if (label.length >= 4 && full.includes(label)) return "partial";
  return "none";
}

/**
 * Confidence that a domain is the searched organisation's own site. The domain label is
 * the strongest signal: a page that only mentions the name (a vendor case study, a job
 * board, a directory) must never outrank the organisation's own domain.
 */
function scoreCandidate(name: string, results: RecognitionSearchResult[], domain: string) {
  const tokens = slugifyCompany(name).split("-").filter((token) => token.length > 1);
  const share = (text: string) => tokens.length
    ? tokens.filter((token) => text.toLowerCase().includes(token)).length / tokens.length
    : 0;
  const titleShare = Math.max(0, ...results.map((result) => share(result.title ?? "")));
  const contentShare = Math.max(0, ...results.map((result) => share(result.content ?? "")));
  const match = nameDomainMatch(name, domain);
  if (match === "exact") return Math.min(96, Math.round(84 + titleShare * 8 + contentShare * 4));
  if (match === "partial") return Math.round(62 + titleShare * 8 + contentShare * 4);
  return Math.round(30 + titleShare * 15 + contentShare * 5);
}

export function candidatesFromSearchResults(input: {
  name: string;
  category: CiOrganisationCategory;
  results: RecognitionSearchResult[];
  checkedAt: string;
}) {
  // One candidate per organisation domain: a careers or docs subdomain is the same company,
  // and the candidate's website is always that domain's homepage.
  const byDomain = new Map<string, { results: RecognitionSearchResult[]; sourceUrls: string[]; hosts: string[] }>();
  for (const result of input.results) {
    if (!result.url) continue;
    try {
      const url = normalizePublicUrl(result.url);
      const host = normalizedHost(new URL(url).hostname);
      if ([...blockedCandidateHosts].some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) continue;
      const domain = organisationDomain(host);
      const existing = byDomain.get(domain);
      if (existing) {
        existing.results.push(result);
        existing.sourceUrls.push(url);
        existing.hosts.push(host);
      } else {
        byDomain.set(domain, { results: [result], sourceUrls: [url], hosts: [host] });
      }
    } catch {
      continue;
    }
  }
  const candidates = [...byDomain.entries()].map(([domain, item]) => {
    // Describe the company from its homepage result when the search returned one.
    const lead = item.results.find((result, index) => item.hosts[index] === domain && new URL(item.sourceUrls[index]).pathname === "/")
      ?? item.results.find((_, index) => item.hosts[index] === domain)
      ?? item.results[0];
    const reportText = `${lead.title ?? ""}. ${lead.content ?? ""}`;
    const governance = input.category === "industry_governance"
      ? extractGovernanceMetadata(reportText, item.sourceUrls, input.checkedAt)
      : { relationships: [], updateSources: [] };
    return {
      id: domain,
      name: input.name,
      officialWebsite: `https://${domain}/`,
      domain,
      logoUrl: null,
      description: lead.content?.trim().slice(0, 220) || null,
      location: null,
      organisationType: input.category === "industry_governance"
        ? "Industry governance organisation"
        : "Company",
      ...governance,
      confidence: scoreCandidate(input.name, item.results, domain),
      sourceUrls: [...new Set(item.sourceUrls)],
    } satisfies CiRecognitionCandidate;
  }).sort((a, b) => b.confidence - a.confidence);
  // Once a domain carries the name, pages that merely mention it are not candidates.
  const named = candidates.filter((candidate) => nameDomainMatch(input.name, candidate.domain) !== "none");
  return (candidates.some((candidate) => nameDomainMatch(input.name, candidate.domain) === "exact") ? named : candidates).slice(0, 4);
}

/**
 * Reads the candidate's homepage: the bare domain first, then www. Only those may set the
 * website. When both refuse (bot protection often answers 403), a host the search returned
 * (careers.acme.com) may lend its logo, but the website stays the organisation's homepage.
 */
export async function inspectCandidateHomepage(candidate: CiRecognitionCandidate, fetcher: typeof fetch) {
  const homepages = [...new Set([candidate.officialWebsite, `https://www.${candidate.domain}/`])];
  for (const website of homepages) {
    const identity = await inspectOfficialWebsite(website, fetcher);
    // A readable page always yields a logo URL (favicon fallback); null means the fetch failed.
    if (identity.logoUrl) return identity;
  }
  const otherHosts = [...new Set(candidate.sourceUrls.map((url) => new URL("/", url).toString()))]
    .filter((url) => !homepages.includes(url))
    .slice(0, 1);
  for (const website of otherHosts) {
    const identity = await inspectOfficialWebsite(website, fetcher);
    if (identity.logoUrl) return { website: candidate.officialWebsite, title: null, description: null, logoUrl: identity.logoUrl };
  }
  return { website: candidate.officialWebsite, title: null, description: null, logoUrl: null };
}

export async function recognizeOrganisation(
  input: Record<string, unknown>,
  options: {
    fetcher?: typeof fetch;
    now?: () => Date;
    telemetry?: UsageEventTelemetry;
    id?: () => string;
  } = {},
): Promise<CiRecognitionResult> {
  const name = boundedText(input.name, "Organisation name", { required: true, max: 160 });
  const category = input.category === "industry_governance" ? input.category : "competitor";
  const fetcher = options.fetcher ?? fetch;
  const checkedAt = (options.now ?? (() => new Date()))().toISOString();
  if (typeof input.websiteUrl === "string" && input.websiteUrl.trim()) {
    const identity = await inspectOfficialWebsite(input.websiteUrl, fetcher);
    const domain = normalizedOrganisationDomain(identity.website)!;
    return {
      state: "matched",
      candidates: [{
        id: domain,
        name,
        officialWebsite: identity.website,
        domain,
        logoUrl: identity.logoUrl,
        description: identity.description,
        location: null,
        organisationType: category === "industry_governance" ? "Industry governance organisation" : "Company",
        relationships: [],
        updateSources: [],
        confidence: 100,
        sourceUrls: [identity.website],
      }],
      message: "Official website validated.",
    };
  }
  const apiKey = providerKey("tavily");
  if (!apiKey) {
    return {
      state: "no_match",
      candidates: [],
      message: "Automatic recognition is not configured. Enter the official website to continue.",
    };
  }
  try {
    const searchStartedAt = Date.now();
    const focus = category === "industry_governance"
      ? "official organisation website members affiliations publications consultations standards guidance"
      : "official company website";
    const payload = await runTavilySearch({
      query: `\"${name}\" ${focus}`,
      apiKey,
      fetcher,
      searchDepth: "basic",
      maxResults: MAX_RECOGNITION_RESULTS,
      includeAnswer: false,
    });
    if (options.telemetry) {
      try {
        await options.telemetry.reportUsageEvent({
          external_event_id: `organisation-recognition:${(options.id ?? (() => crypto.randomUUID()))()}`,
          timestamp: checkedAt,
          project: "pmm-os",
          module: "competitor-intelligence",
          workflow: "organisation-recognition",
          task: "official-website-lookup",
          provider: "tavily",
          model: "tavily-search-basic",
          environment: process.env.NODE_ENV === "production" ? "production" : "development",
          usage: {
            input_tokens: 0,
            cached_input_tokens: 0,
            output_tokens: 0,
            reasoning_tokens: 0,
            image_units: 0,
            audio_units: 0,
            tool_calls: 0,
            page_count: 0,
            search_count: 1,
            credit_count: 1,
            browser_minutes: 0,
          },
          latency_ms: Date.now() - searchStartedAt,
          retry_count: 0,
          status: payload ? "success" : "failed",
          request_id: payload?.requestId,
          metadata: {
            operation: "organisation_recognition",
            category,
            result_count: payload?.results?.length ?? 0,
          },
          raw_usage: { query_count: 1, result_count: payload?.results?.length ?? 0 },
        });
      } catch {
        // Telemetry must never turn a completed recognition lookup into a failure.
      }
    }
    if (!payload) throw new Error("recognition provider failed");
    const candidates = candidatesFromSearchResults({ name, category, results: payload.results ?? [], checkedAt });
    const hydrated = await Promise.all(candidates.map(async (candidate) => {
      const identity = await inspectCandidateHomepage(candidate, fetcher);
      // A redirect to a deep page (a locale or login path) still means the homepage is the root.
      const website = new URL("/", identity.website).toString();
      return {
        ...candidate,
        officialWebsite: website,
        domain: normalizedOrganisationDomain(website) ?? candidate.domain,
        logoUrl: identity.logoUrl,
        description: identity.description ?? candidate.description,
      };
    }));
    // Two search domains can redirect to the same site; keep the stronger one.
    const seenDomains = new Set<string>();
    const unique = hydrated.filter((candidate) => !seenDomains.has(candidate.domain) && Boolean(seenDomains.add(candidate.domain)));
    hydrated.length = 0;
    hydrated.push(...unique);
    if (!hydrated.length) return { state: "no_match", candidates: [], message: "No reliable match was found. Enter the official website to continue." };
    const ambiguous = hydrated.length > 1 && hydrated[0].confidence - hydrated[1].confidence < 18;
    return {
      state: ambiguous ? "ambiguous" : "matched",
      candidates: hydrated,
      message: ambiguous ? "More than one credible match was found. Choose the right organisation." : "A likely official organisation was found.",
    };
  } catch {
    return { state: "failed", candidates: [], message: "Recognition could not be completed. Enter the official website or try again." };
  }
}

export function chooseLogoUpdate(input: {
  currentUrl: string | null;
  currentSource: "automatic" | "manual" | null;
  nextUrl: string | null;
  nextSource: "automatic" | "manual";
}) {
  if (input.currentSource === "manual" && input.nextSource === "automatic") {
    return { logoUrl: input.currentUrl, logoSource: input.currentSource, changed: false };
  }
  return { logoUrl: input.nextUrl, logoSource: input.nextSource, changed: input.currentUrl !== input.nextUrl || input.currentSource !== input.nextSource };
}

export async function validateManualLogoUrl(
  value: unknown,
  fetcher: typeof fetch = fetch,
) {
  const raw = boundedText(value, "Logo URL", { max: 2_000 });
  if (!raw) return null;
  const url = normalizePublicUrl(raw);
  let response = await fetcher(url, { method: "HEAD", redirect: "follow" });
  if (response.status === 403 || response.status === 405 || !response.headers.get("content-type")) {
    response = await fetcher(url, {
      method: "GET",
      headers: { range: "bytes=0-1023", accept: "image/*" },
      redirect: "follow",
    });
  }
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (!response.ok || !/^image\/(?:png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)/.test(contentType)) {
    throw new Error("The logo URL must return a supported image.");
  }
  if (contentLength > 2_000_000) throw new Error("The logo image must be 2 MB or smaller.");
  return normalizePublicUrl(response.url || url);
}
