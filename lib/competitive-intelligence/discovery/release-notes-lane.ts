import { classifyCandidate, hostOf, registrableDomain, trustTier, type SourceTrustTier } from "../source-discovery";

/**
 * Release-notes lane (pure). Turns raw search hits and conventional-path probes into at most three
 * ranked candidates for one company. No network: the server module supplies the hits and reads pages.
 */

/** How often a confirmed release-notes source is checked: the longest cadence the register allows, monthly. */
export const RELEASE_NOTES_CADENCE_HOURS = 720;
export const MAX_RELEASE_NOTES_CANDIDATES = 3;

export interface RawHit {
  url: string;
  title?: string;
  snippet?: string;
  origin: "search" | "conventional" | "known";
}

export interface ReleaseNotesCandidate {
  url: string;
  label: string;
  tier: SourceTrustTier;
  score: number;
  origin: RawHit["origin"];
  reasons: string[];
  snippet?: string;
  /** Set by the server once the page was read: whether the page is about this company. */
  identity?: "confirmed" | "alias" | "ambiguous" | "unread" | "lookalike";
  /** A look-alike that was decided against earlier (not just now): shown so the decision can be taken back. */
  remembered?: boolean;
}

/** Names the pages people use for release notes. Matched on the path, the host and the title. */
// "releases" alone names a release list, but "press-releases" and "news-releases" are announcements, not release notes.
const MARKER = /(release[-_ ]?notes?|change[-_ ]?logs?|what'?s[-_ ]?new|product[-_ ]?updates?|new[-_ ]?features?|(?<!press[-_ ])(?<!news[-_ ])(?<!media[-_ ])releases)/i;
const MARKER_SEGMENT = /^(release[-_]?notes?|change[-_]?logs?|what'?s[-_]?new|whats[-_]?new|product[-_]?updates?|releases)$/i;

/** Hosts that describe or discuss a vendor rather than publish its own notes. */
const THIRD_PARTY_HOSTS = [
  "g2.com", "capterra.com", "softwareadvice.com", "trustradius.com", "getapp.com", "producthunt.com", "alternativeto.net",
  "linkedin.com", "youtube.com", "x.com", "twitter.com", "facebook.com", "medium.com", "reddit.com", "quora.com", "wikipedia.org",
  "crunchbase.com", "pitchbook.com", "stackshare.io", "sourceforge.net",
];

const isThirdParty = (host: string) => THIRD_PARTY_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));

/** The release-notes queries for a company: the plain one a person would type, plus the changelog wording. */
export function releaseNotesQueries(companyName: string, alsoKnownAs: readonly string[] = []): string[] {
  const name = companyName.trim();
  const others = alsoKnownAs.map((alias) => alias.trim()).filter((alias) => alias && alias.toLowerCase() !== name.toLowerCase()).slice(0, 1);
  return [`"${name}" release notes`, `"${name}" changelog what's new product updates`, ...others.map((alias) => `"${alias}" release notes`)];
}

/**
 * One entry per section, not per post: a hit on /docs/release-notes/2026-05 stands for /docs/release-notes.
 * A hit with no release-notes segment is kept as it is.
 */
export function sectionUrl(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  parsed.search = "";
  const segments = parsed.pathname.split("/").filter(Boolean);
  const at = segments.findIndex((segment) => MARKER_SEGMENT.test(segment));
  if (at >= 0) parsed.pathname = `/${segments.slice(0, at + 1).join("/")}`;
  else parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  return parsed.toString().replace(/\/$/, "");
}

/**
 * One post, not a section: a help-center article ("/articles/38012-Release-Notes-May-24-May-30-2025") or a page whose name
 * ends in a date ("release-notes-march-2026"). Monitoring a post watches nothing new, so it is never offered as the place
 * release notes live. A hit under a release-notes segment is already collapsed to that section before this is asked.
 */
export function isSinglePost(url: string): boolean {
  const path = new URL(url).pathname.replace(/\/+$/, "");
  const last = decodeURIComponent(path.split("/").pop() ?? "");
  if (/\/articles?\/[^/]+$/i.test(path)) return true;
  if (/(release[-_]?notes?|change[-_]?log|what'?s[-_]?new|product[-_]?updates?)[-_].*(?:19|20)\d{2}\b/i.test(last)) return true;
  return /(?:^|[-_])(?:19|20)\d{2}[-_](?:0?[1-9]|1[0-2])(?:[-_]\d{1,2})?$/.test(last);
}

const keyOf = (url: string) => sectionUrl(url).toLowerCase().replace(/^https?:\/\/(www\.)?/, "");

interface Context {
  companyName: string;
  aliases?: string[];
  websiteUrl: string | null;
  /** Other domains the company owns; a page on one counts as the company's own site. */
  ownedDomains?: readonly string[];
  /** Canonical URLs the company already monitors. */
  existingUrls: ReadonlySet<string>;
}

function mentionsName(text: string, names: string[]) {
  const lowered = text.toLowerCase();
  return names.some((name) => name.trim().length >= 3 && lowered.includes(name.trim().toLowerCase()));
}

export function scoreHit(hit: RawHit, context: Context): ReleaseNotesCandidate | null {
  let section: string;
  try { section = sectionUrl(hit.url); } catch { return null; }
  const parsed = new URL(section);
  const host = hostOf(section) ?? "";
  if (isThirdParty(host)) return null;
  if (isSinglePost(section)) return null;

  const reasons: string[] = [];
  let score = 0;
  const classified = classifyCandidate(section);
  if (classified.sourceClass === "release_notes") { score += 40; reasons.push("Looks like a release-notes page by its address"); }
  else if (MARKER.test(parsed.pathname) || MARKER.test(host)) { score += 30; reasons.push("The address names release notes or a changelog"); }
  if (hit.title && MARKER.test(hit.title)) { score += 15; reasons.push("The page title says release notes or changelog"); }
  if (score === 0) return null; // Not release notes by any signal: a blog post or a product page that merely mentions them.

  const tier = trustTier({ candidateUrl: section, websiteUrl: context.websiteUrl, linkedFromOfficial: false, reciprocal: false, ownedHosts: context.ownedDomains });
  if (tier === "A") { score += 25; reasons.push("On the company's own domain"); }
  else { score -= 15; reasons.push("Not on the company's own domain"); }

  const names = [context.companyName, ...(context.aliases ?? [])];
  if (mentionsName(`${hit.title ?? ""} ${hit.snippet ?? ""}`, names)) { score += 10; reasons.push("Names the company"); }
  else if (tier !== "A") return null; // Off-domain and never names the company: the same-name trap.

  // The section root outranks a deeper page that happened to match.
  const depth = parsed.pathname.split("/").filter(Boolean).length;
  score -= Math.min(10, Math.max(0, depth - 1) * 3);
  if (hit.origin === "conventional") reasons.push("A conventional address that exists on the site");
  // The earlier scan of the company's site already found this page: known without spending a search, and a person ignored it only if they said so.
  if (hit.origin === "known") { score += 10; reasons.push("Found by the earlier scan of the company's site"); }

  return {
    url: section, label: `${context.companyName} release notes`, tier, score: Math.max(0, Math.min(100, score)),
    origin: hit.origin, reasons, ...(hit.snippet ? { snippet: hit.snippet.slice(0, 280) } : {}),
  };
}

/** Best three distinct sections the company does not already monitor. Ties go to the shorter address. */
export function rankReleaseNotes(hits: RawHit[], context: Context): ReleaseNotesCandidate[] {
  const existing = new Set([...context.existingUrls].map((url) => keyOf(url)));
  const best = new Map<string, ReleaseNotesCandidate>();
  for (const hit of hits) {
    const candidate = scoreHit(hit, context);
    if (!candidate) continue;
    const key = keyOf(candidate.url);
    if (existing.has(key)) continue;
    const previous = best.get(key);
    // A search hit carries the title and snippet, so it wins over the same address found by probing.
    if (!previous || candidate.score > previous.score || (candidate.score === previous.score && candidate.origin !== "conventional" && previous.origin === "conventional")) best.set(key, candidate);
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || a.url.length - b.url.length)
    .slice(0, MAX_RELEASE_NOTES_CANDIDATES);
}

/** Candidates on the company's own domain: when the search finds none, probing conventional addresses is worth the requests. */
export function needsProbing(candidates: ReleaseNotesCandidate[]): boolean {
  return !candidates.some((candidate) => candidate.tier === "A");
}

/** The domain to search within for the company's own pages, or null when no website is known. */
export function ownDomain(websiteUrl: string | null): string | null {
  const host = websiteUrl ? hostOf(websiteUrl) : null;
  return host ? registrableDomain(host) : null;
}
