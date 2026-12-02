import { extractLinks } from "./gated-downloads";
import { hostOf, registrableDomain, trustTier, type SourceTrustTier } from "../source-discovery";

/**
 * Customer-cases finder (pure). A company's customer stories live in a directory ("/customers", "/case-studies")
 * that lists one page per story. This reads the HTML of a candidate directory, counts the stories it lists, and
 * ranks the candidates. Open stories need no email, so this is separate from the gated-downloads finder: the
 * directory is what gets confirmed and monitored, and the stories are collected from it.
 */

export const MAX_CASE_DIRECTORIES = 3;
/** A page listing fewer stories than this is a testimonial strip, not a directory. */
export const MIN_STORIES = 3;
/** Stories named as samples on the card. */
const SAMPLE_COUNT = 3;

/** Section names that mean customer stories, strongest first. */
const SECTION = /^(customer-stories|case-studies|case-study|success-stories|customer-success|customers|stories|testimonials|clients)$/i;
const SECTION_WEIGHT: Record<string, number> = {
  "customer-stories": 30, "case-studies": 30, "case-study": 26, "success-stories": 28, "customer-success": 20, customers: 24, stories: 14, testimonials: 10, clients: 12,
};
const NOISE = /\/(login|signin|signup|cart|careers?|jobs?|privacy|terms|cookie|legal|contact|pricing|tag|category|page|feed|search|author)(\/|$)/i;

export const CONVENTIONAL_DIRECTORIES = ["/customers", "/case-studies", "/customer-stories", "/success-stories", "/resources/case-studies", "/resources/customer-stories", "/stories", "/clients"];

export interface Story { url: string; title: string }

export interface DirectoryReading {
  /** The directory address as read (after redirects). */
  url: string;
  stories: Story[];
  /** True when the page links to more pages of the list, so the count is a floor. */
  paginated: boolean;
}

const decode = (value: string) => value.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');

/** One story link per page: under the directory's path, one level or more deeper, and not navigation or a filter. */
export function readDirectory(html: string, pageUrl: string): DirectoryReading {
  const page = new URL(pageUrl);
  const base = page.pathname.replace(/\/+$/, "");
  const stories = new Map<string, Story>();
  let paginated = /<link[^>]+rel=["']next["']/i.test(html);
  for (const link of extractLinks(html, pageUrl)) {
    const target = new URL(link.href);
    if (hostOf(link.href) !== hostOf(pageUrl)) continue;
    if (/[?&](page|paged|p)=\d+/i.test(target.search) || /\/page\/\d+/i.test(target.pathname)) { paginated = true; continue; }
    if (target.search && /[?&](tag|category|filter|industry|sort)=/i.test(target.search)) continue;
    const path = target.pathname.replace(/\/+$/, "");
    if (!base || !path.startsWith(`${base}/`) || path === base || NOISE.test(path)) continue;
    const key = `${target.origin}${path}`.toLowerCase();
    const text = decode(link.text).replace(/\s+/g, " ").trim();
    // A story link names a customer or a result. A bare "Read more" still counts, with its title taken from the address.
    const title = /^(read more|learn more|read the story|view|see more|read case study|read the case study)$/i.test(text) || text.length < 4
      ? decodeURIComponent(path.split("/").pop() ?? "").replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
      : text.slice(0, 160);
    const previous = stories.get(key);
    if (!previous || (previous.title.length < title.length && !/^read/i.test(title))) stories.set(key, { url: `${target.origin}${path}`, title });
  }
  return { url: pageUrl, stories: [...stories.values()], paginated };
}

const addressKey = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "").toLowerCase();
/** Whether two addresses name the same page, ignoring scheme, www and a trailing slash. */
export const sameAddress = (a: string, b: string) => addressKey(a) === addressKey(b);

export interface DirectoryCandidate {
  url: string;
  label: string;
  tier: SourceTrustTier;
  score: number;
  /** Stories listed on the page read; a floor when `paginated`. */
  stories: number;
  paginated: boolean;
  samples: string[];
  reasons: string[];
}

/** Where to look: navigation links on the home page first, then the conventional addresses. */
export function directoryTargets(websiteUrl: string, homeHtml: string | null, limit = 6): string[] {
  const origin = new URL(websiteUrl).origin;
  const found: string[] = [];
  if (homeHtml) {
    for (const link of extractLinks(homeHtml, websiteUrl)) {
      const parsed = new URL(link.href);
      if (hostOf(link.href) !== hostOf(websiteUrl) || NOISE.test(parsed.pathname)) continue;
      const segments = parsed.pathname.split("/").filter(Boolean);
      if (segments.length >= 1 && segments.length <= 2 && SECTION.test(segments[segments.length - 1]!)) found.push(`${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`);
    }
  }
  for (const path of CONVENTIONAL_DIRECTORIES) found.push(`${origin}${path}`);
  return [...new Set(found)].slice(0, limit);
}

/**
 * Scores one read directory. Returns null when the page is not a directory of stories. Stories count most
 * (capped, so a huge archive does not drown a tidy one), then how plainly the address names customer stories,
 * then whether the page is on the company's own domain.
 */
export function scoreDirectory(reading: DirectoryReading, context: { companyName: string; websiteUrl: string | null; ownedDomains?: readonly string[]; existingUrls: ReadonlySet<string> }): DirectoryCandidate | null {
  if (reading.stories.length < MIN_STORIES) return null;
  if ([...context.existingUrls].some((existing) => sameAddress(existing, reading.url))) return null;
  const last = new URL(reading.url).pathname.split("/").filter(Boolean).pop() ?? "";
  const reasons: string[] = [`${reading.stories.length}${reading.paginated ? "+" : ""} stories listed`];
  let score = Math.min(40, reading.stories.length * 3);
  const weight = SECTION_WEIGHT[last.toLowerCase()] ?? 0;
  if (weight) { score += weight; reasons.push("The address names customer stories"); }
  const tier = trustTier({ candidateUrl: reading.url, websiteUrl: context.websiteUrl, linkedFromOfficial: false, reciprocal: false, ownedHosts: context.ownedDomains });
  if (tier === "A") { score += 20; reasons.push("On the company's own domain"); }
  else { score -= 20; reasons.push("Not on the company's own domain"); }
  if (reading.paginated) { score += 4; reasons.push("The list continues on more pages"); }
  return {
    url: reading.url.replace(/\/+$/, ""), label: `${context.companyName} customer stories`, tier, score: Math.max(0, Math.min(100, score)),
    stories: reading.stories.length, paginated: reading.paginated, samples: reading.stories.slice(0, SAMPLE_COUNT).map((story) => story.title), reasons,
  };
}

/** Best three distinct directories. A directory nested inside a better one is dropped (/resources/case-studies under /case-studies). */
export function rankDirectories(candidates: readonly DirectoryCandidate[]): DirectoryCandidate[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score || a.url.length - b.url.length);
  const picked: DirectoryCandidate[] = [];
  for (const candidate of sorted) {
    const duplicate = picked.some((other) => hostOf(other.url) === hostOf(candidate.url) && (new URL(other.url).pathname === new URL(candidate.url).pathname || other.samples[0] === candidate.samples[0]));
    if (!duplicate) picked.push(candidate);
    if (picked.length >= MAX_CASE_DIRECTORIES) break;
  }
  return picked;
}

/** The usual customer-story addresses on each other domain the company owns: where an old brand's stories may still live. */
export function ownedDomainTargets(ownedDomains: readonly string[], websiteUrl: string | null): string[] {
  const own = websiteUrl ? hostOf(websiteUrl) : null;
  return ownedDomains
    .filter((domain) => domain && registrableDomain(domain) !== (own ? registrableDomain(own) : null))
    .flatMap((domain) => ["/customers", "/case-studies", "/customer-stories"].map((path) => `https://${domain}${path}`));
}

/** The domain to search within for the company's own stories, or null. */
export function ownDomain(websiteUrl: string | null): string | null {
  const host = websiteUrl ? hostOf(websiteUrl) : null;
  return host ? registrableDomain(host) : null;
}

export function caseStoryQueries(companyName: string): string[] {
  const name = companyName.trim();
  return [`"${name}" customer stories case studies`];
}
