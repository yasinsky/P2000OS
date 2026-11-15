import { decodeEntities as decodeHtmlEntities } from "./content";
import { discoverLogoFromHtml, normalizedOrganisationDomain, type CiRecognitionResult } from "./recognition";
import { boundedText, normalizePublicUrl } from "./validation";
import { CiValidationError } from "./types";

/**
 * Onboarding step 1 (PRD C): resolve the own company from a name or a website.
 * Suggestion-only: this module proposes an identity and never saves anything.
 * Saving happens when the person presses Confirm, through the normal create
 * endpoint with `isSelf: true`.
 */

export type OwnCompanyNameSource = "og:site_name" | "schema.org" | "title" | "input";

export interface OwnCompanyProposal {
  name: string;
  websiteUrl: string;
  domain: string;
  logoUrl: string | null;
  description: string | null;
  nameSource: OwnCompanyNameSource;
  /** Other names seen on the homepage, so a person can pick the right one. */
  alternativeNames: string[];
  confidence: number;
  /**
   * Pages on the company's own domain that the lookup already saw (blog, newsroom, careers…).
   * Handed to the step 2 source scan as starting points; never saved on their own.
   */
  sourceHints: string[];
}

export interface OwnCompanyResolution {
  state: "proposed" | "ambiguous" | "no_match" | "unreachable";
  proposals: OwnCompanyProposal[];
  message: string;
  /** Always false: resolution never writes. Present so callers and tests can assert it. */
  saved: false;
}

export interface SiteIdentity {
  title: string | null;
  siteName: string | null;
  schemaName: string | null;
  description: string | null;
}

export interface OwnCompanyDependencies {
  /** Bounded collector homepage fetch (robots, redirects, content type, size). Returns raw HTML. */
  fetchHomepage(url: string): Promise<{ finalUrl: string; html: string }>;
  /** Name → candidate websites (recognition.ts, search-grounded). */
  recognize(name: string): Promise<CiRecognitionResult>;
}

function metaContent(html: string, key: string) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (name !== key) continue;
    const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
    if (content?.trim()) return clean(content);
  }
  return null;
}

function clean(value: string) {
  return decodeHtmlEntities(value.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function schemaOrganisationName(html: string) {
  const blocks = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) ?? [];
  for (const block of blocks.slice(0, 8)) {
    const body = block.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, "");
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }
    const queue: unknown[] = [parsed];
    while (queue.length) {
      const item = queue.shift();
      if (Array.isArray(item)) {
        queue.push(...item);
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      if (Array.isArray(record["@graph"])) queue.push(...record["@graph"]);
      const types = Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]];
      if (types.some((type) => typeof type === "string" && /^(Organization|Corporation|Company|LocalBusiness|SoftwareApplication|WebSite)$/i.test(type))
        && typeof record.name === "string" && record.name.trim()) {
        return clean(record.name);
      }
    }
  }
  return null;
}

export function extractSiteIdentity(html: string): SiteIdentity {
  const rawTitle = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  return {
    title: rawTitle ? clean(rawTitle) || null : null,
    siteName: metaContent(html, "og:site_name") ?? metaContent(html, "application-name"),
    schemaName: schemaOrganisationName(html),
    description: metaContent(html, "og:description") ?? metaContent(html, "description"),
  };
}

const TITLE_NOISE = /^(home|homepage|welcome|official site|official website)$/i;

/** "Acme | The work platform" → "Acme"; "Home - Acme" → "Acme". */
export function nameFromTitle(title: string | null) {
  if (!title) return null;
  const parts = title
    .split(/\s+[|–—·:-]\s+/)
    .map((part) => part.replace(/^welcome to\s+/i, "").trim())
    .filter((part) => part && !TITLE_NOISE.test(part));
  if (!parts.length) return null;
  // The brand is usually the shortest segment: taglines are long.
  const sorted = [...parts].sort((left, right) => left.length - right.length);
  const name = sorted[0];
  return name.length <= 80 ? name : null;
}

/** Picks the most specific name the homepage states about itself. */
export function proposeNameFromIdentity(identity: SiteIdentity, domain: string): { name: string; source: OwnCompanyNameSource; alternatives: string[] } {
  const titleName = nameFromTitle(identity.title);
  const ordered: Array<[string | null, OwnCompanyNameSource]> = [
    [identity.siteName, "og:site_name"],
    [identity.schemaName, "schema.org"],
    [titleName, "title"],
  ];
  const found = ordered.filter((item): item is [string, OwnCompanyNameSource] => Boolean(item[0] && item[0].length <= 80));
  if (!found.length) {
    const label = domain.split(".")[0] ?? domain;
    return { name: label.charAt(0).toUpperCase() + label.slice(1), source: "input", alternatives: [] };
  }
  const [name, source] = found[0];
  const alternatives = [...new Set(found.slice(1).map(([value]) => value))].filter((value) => value.toLowerCase() !== name.toLowerCase());
  return { name, source, alternatives };
}

/** Non-homepage pages on the candidate's own domain (subdomains included), most useful first. */
function ownDomainPages(urls: string[], domain: string) {
  return [...new Set(urls)].filter((value) => {
    try {
      const url = new URL(value);
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      return (host === domain || host.endsWith(`.${domain}`)) && !(host === domain && url.pathname === "/");
    } catch {
      return false;
    }
  }).slice(0, 8);
}

export async function resolveOwnCompany(
  input: Record<string, unknown>,
  dependencies: OwnCompanyDependencies,
): Promise<OwnCompanyResolution> {
  const name = boundedText(input.name, "Company name", { max: 160 });
  const websiteRaw = boundedText(input.websiteUrl, "Website", { max: 2_000 });
  if (!name && !websiteRaw) {
    throw new CiValidationError("Enter your company's name or its website.", "OWN_COMPANY_INPUT_REQUIRED");
  }
  if (websiteRaw) {
    let websiteUrl: string;
    try {
      websiteUrl = normalizePublicUrl(/^https?:\/\//i.test(websiteRaw) ? websiteRaw : `https://${websiteRaw}`);
    } catch {
      throw new CiValidationError("Enter a public website address, for example https://example.com.", "OWN_COMPANY_INVALID_WEBSITE");
    }
    let page: { finalUrl: string; html: string };
    try {
      page = await dependencies.fetchHomepage(websiteUrl);
    } catch {
      const domain = normalizedOrganisationDomain(websiteUrl) ?? websiteUrl;
      return {
        state: "unreachable",
        proposals: name ? [{
          name, websiteUrl, domain, logoUrl: null, description: null, nameSource: "input", alternativeNames: [], confidence: 50, sourceHints: [],
        }] : [],
        message: name
          ? "The homepage could not be read, so the website is unverified. Check both values before confirming."
          : "The homepage could not be read. Enter your company name as well, then confirm.",
        saved: false,
      };
    }
    const finalUrl = normalizePublicUrl(page.finalUrl || websiteUrl);
    const homepage = new URL("/", finalUrl).toString();
    const domain = normalizedOrganisationDomain(homepage) ?? new URL(homepage).hostname;
    const identity = extractSiteIdentity(page.html);
    const proposed = proposeNameFromIdentity(identity, domain);
    const chosen = name
      ? { name, source: "input" as const, alternatives: [proposed.name, ...proposed.alternatives].filter((value) => value.toLowerCase() !== name.toLowerCase()) }
      : proposed;
    return {
      state: "proposed",
      proposals: [{
        name: chosen.name,
        websiteUrl: homepage,
        domain,
        logoUrl: discoverLogoFromHtml(page.html, homepage),
        description: identity.description,
        nameSource: chosen.source,
        alternativeNames: [...new Set(chosen.alternatives)].slice(0, 3),
        confidence: chosen.source === "input" ? 90 : chosen.source === "title" ? 70 : 85,
        sourceHints: [],
      }],
      message: name
        ? "Website read. Check the name and the website, then confirm."
        : `We read the name from the homepage (${proposed.source === "input" ? "domain" : proposed.source}). Check it, then confirm.`,
      saved: false,
    };
  }
  const recognition = await dependencies.recognize(name);
  const proposals = recognition.candidates.slice(0, 4).map((candidate): OwnCompanyProposal => ({
    name,
    websiteUrl: candidate.officialWebsite,
    domain: candidate.domain,
    logoUrl: candidate.logoUrl,
    description: candidate.description,
    nameSource: "input",
    alternativeNames: [],
    confidence: candidate.confidence,
    sourceHints: ownDomainPages(candidate.sourceUrls, candidate.domain),
  }));
  if (!proposals.length) {
    return {
      state: "no_match",
      proposals: [],
      message: recognition.message || "No website was found for that name. Enter your website instead.",
      saved: false,
    };
  }
  return {
    state: recognition.state === "ambiguous" ? "ambiguous" : "proposed",
    proposals,
    message: recognition.state === "ambiguous"
      ? "More than one website matches. Choose yours, then confirm."
      : proposals.length > 1
        ? "We found a likely website. Check it, or choose another match, then confirm."
        : "We found a likely website. Check it, then confirm.",
    saved: false,
  };
}
