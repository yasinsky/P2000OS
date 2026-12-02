import { classifyDiscoverySource } from "./profile-scan";
export { createHostThrottle, robotsCrawlDelayMs } from "./host-throttle";
import type { CiScanManifestEntry, CiSourceClass } from "./types";

/**
 * Source discovery (pure rules). Finds, classifies and identity-checks a company's
 * official sources. Network access lives in source-discovery-server.ts; everything
 * here takes text in and returns decisions, so it is unit-testable offline.
 *
 * Trust tiers: A = on the company's own domain or a subdomain; B = linked from the
 * official site and sharing its identity; C = anything else (never auto-enabled).
 */

export type SourceTrustTier = "A" | "B" | "C";
export type IdentityVerdict = "confirmed" | "alias" | "ambiguous" | "rejected";
export type SourceRole = "product_knowledge" | "timeline_feed" | "timeline_candidates" | "social" | "other";
export type SourceApplyDecision = "auto_enable" | "review" | "ignore";

export const DISCOVERY_LIMITS = {
  maxRequestsPerRun: 40,
  maxCandidates: 12,
  maxAutoEnabled: 8,
  autoEnableMinScore: 70,
} as const;

/** Classes that may be monitored without a human look, once identity is confirmed on Tier A. */
export const AUTO_ENABLE_CLASSES: readonly CiSourceClass[] = [
  "product_documentation",
  "support_site",
  "release_notes",
  "newsroom",
  "blog",
];

/** Terms that tie a page to this product category; the same-name collision check. */
export const DEFAULT_DOMAIN_VOCABULARY = [
  "xbrl", "ixbrl", "esef", "esrs", "csrd", "taxonomy", "annual report", "sustainability report",
  "financial reporting", "regulatory filing", "tagging", "disclosure",
];

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac"]);

export function hostOf(url: string) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function registrableDomain(host: string) {
  const labels = host.split(".");
  if (labels.length <= 2) return host;
  const tail = labels.slice(-2);
  return SECOND_LEVEL.has(tail[0]) && tail[1].length === 2 ? labels.slice(-3).join(".") : tail.join(".");
}

export function trustTier(input: {
  candidateUrl: string;
  websiteUrl: string | null;
  linkedFromOfficial: boolean;
  reciprocal: boolean;
  /** Other domains the company owns (an old brand's site). A page on one is as much its own as a page on its website. */
  ownedHosts?: readonly string[];
}): SourceTrustTier {
  const candidate = hostOf(input.candidateUrl);
  const website = input.websiteUrl ? hostOf(input.websiteUrl) : null;
  if (candidate && website) {
    const root = registrableDomain(website);
    if (candidate === website || candidate === root || candidate.endsWith(`.${root}`)) return "A";
  }
  if (candidate && input.ownedHosts?.some((owned) => { const root = registrableDomain(owned.toLowerCase().replace(/^www\./, "")); return candidate === root || candidate.endsWith(`.${root}`); })) return "A";
  return input.linkedFromOfficial && input.reciprocal ? "B" : "C";
}

export function sourceRole(sourceClass: CiSourceClass): SourceRole {
  switch (sourceClass) {
    case "product_documentation":
    case "support_site":
      return "product_knowledge";
    case "release_notes":
    case "newsroom":
    case "press_release_service":
      return "timeline_feed";
    case "blog":
    case "event_website":
    case "public_newsletter":
    case "podcast_transcript":
      return "timeline_candidates";
    case "linkedin":
    case "youtube":
      return "social";
    default:
      return "other";
  }
}

/** Hosted help centers and changelog tools that signal a class beyond the URL words. */
const PLATFORM_FINGERPRINTS: Array<{ pattern: RegExp; sourceClass: CiSourceClass }> = [
  { pattern: /\/hc\/[a-z-]+\/(?:categories|sections|articles)/i, sourceClass: "support_site" },
  { pattern: /^\/hc\/?/i, sourceClass: "support_site" },
  { pattern: /^\/(?:changelog|whats-new|what-s-new|product-updates?)(\/|$)/i, sourceClass: "release_notes" },
];

export function classifyCandidate(url: string) {
  const parsed = new URL(url);
  for (const fingerprint of PLATFORM_FINGERPRINTS) {
    if (fingerprint.pattern.test(parsed.pathname)) {
      return { sourceClass: fingerprint.sourceClass, accessMode: "collectable" as CiScanManifestEntry["accessMode"] };
    }
  }
  if (/^(?:release-?notes|releases|changelog|whats-?new)\./i.test(parsed.hostname)) {
    return { sourceClass: "release_notes" as CiSourceClass, accessMode: "collectable" as CiScanManifestEntry["accessMode"] };
  }
  const classified = classifyDiscoverySource(url);
  // "resources" hubs hold webinars, whitepapers and regulation content: timeline candidates.
  if (classified.sourceClass === "corporate_website" && /^\/(?:resources|library|insights)(\/|$)/i.test(parsed.pathname)) {
    return { sourceClass: "blog" as CiSourceClass, accessMode: classified.accessMode };
  }
  return classified;
}

export function extractLinks(html: string, baseUrl: string) {
  const urls = new Set<string>();
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const href = (match[1] ?? match[2] ?? "").replaceAll("&amp;", "&").trim();
    if (!href || /^(?:#|mailto:|tel:|javascript:)/i.test(href)) continue;
    try {
      const url = new URL(href, baseUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      url.hash = "";
      urls.add(url.toString());
    } catch {
      // Malformed hrefs are not candidates.
    }
  }
  return [...urls];
}

export function detectFeedLinks(html: string, baseUrl: string) {
  const feeds: string[] = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\brel\s*=\s*["']?alternate/i.test(tag)) continue;
    if (!/\btype\s*=\s*["']?application\/(?:rss|atom)\+xml/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    try {
      feeds.push(new URL((href?.[1] ?? href?.[2] ?? "").replaceAll("&amp;", "&"), baseUrl).toString());
    } catch {
      // Skip unusable feed hrefs.
    }
  }
  return [...new Set(feeds)];
}

export function sitemapsFromRobots(robotsText: string, baseUrl: string) {
  const sitemaps: string[] = [];
  for (const line of robotsText.split(/\r?\n/)) {
    const match = line.match(/^\s*sitemap\s*:\s*(\S+)/i);
    if (!match) continue;
    try {
      sitemaps.push(new URL(match[1], baseUrl).toString());
    } catch {
      // Ignore malformed sitemap lines.
    }
  }
  return [...new Set(sitemaps)];
}


const GENERIC_TITLE_WORDS = /\b(release notes?|changelog|what'?s new|product updates?|help cent(?:er|re)|support|knowledge base|documentation|docs|resources|news(?:room)?|blog|home|welcome to|updates?)\b/gi;

/** Brand named by a page title once generic words are removed, e.g. "Vicosight Release Notes" -> "Vicosight". */
export function brandFromTitle(title: string) {
  const first = title.split(/\s[|\-–—·:]\s|[|–—·]/).map((part) => part.replace(GENERIC_TITLE_WORDS, " ").replace(/\s+/g, " ").trim());
  return first.find((part) => part.length >= 2 && part.length <= 40) ?? null;
}

function normalizeName(value: string) {
  return value.toLowerCase().replace(/\b(inc|ltd|llc|gmbh|oy|ab|as|corp|corporation|company|software|group)\b\.?/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
}

function containsName(haystack: string, name: string) {
  const needle = normalizeName(name);
  return needle.length >= 3 && normalizeName(haystack).includes(needle);
}

export interface IdentityInput {
  companyName: string;
  aliases: string[];
  tier: SourceTrustTier;
  linkedFromOfficial: boolean;
  reciprocal: boolean;
  title: string;
  text: string;
  /** Terms that say a page is about this company's field. Omitted: the built-in financial-reporting list. Empty: nothing is known, so the page cannot be judged by terms. */
  vocabulary?: readonly string[];
  /** Other organisations share the company's name: off its own domain a page is never confirmed by name and terms alone. */
  nameShared?: boolean;
}

export interface IdentityAssessment {
  score: number;
  verdict: IdentityVerdict;
  reasons: string[];
  /** Brand found on an official-domain page that differs from the company name. */
  aliasCandidate: string | null;
}

export function assessSourceIdentity(input: IdentityInput): IdentityAssessment {
  const reasons: string[] = [];
  let score = input.tier === "A" ? 45 : input.tier === "B" ? 25 : 5;
  reasons.push(`Trust tier ${input.tier}`);
  if (input.linkedFromOfficial) { score += 15; reasons.push("Linked from the official site"); }
  if (input.reciprocal) { score += 5; reasons.push("Links back to the official site"); }

  const surface = `${input.title}\n${input.text.slice(0, 20_000)}`;
  const names = [input.companyName, ...input.aliases];
  const nameMatch = names.some((name) => containsName(surface, name));
  if (nameMatch) { score += 25; reasons.push("Company or alias name appears on the page"); }

  const lowered = surface.toLowerCase();
  const vocabularyHits = (input.vocabulary ?? DEFAULT_DOMAIN_VOCABULARY).filter((term) => lowered.includes(term.toLowerCase())).length;
  if (vocabularyHits) { score += Math.min(15, vocabularyHits * 5); reasons.push(`${vocabularyHits} category term(s) on the page`); }
  score = Math.min(100, score);

  const brand = brandFromTitle(input.title);
  const brandDiffers = !!brand && !names.some((name) => containsName(brand, name) || containsName(name, brand));
  if (input.tier === "A" && !nameMatch && brandDiffers && vocabularyHits > 0) {
    reasons.push(`Official domain shows a different brand: ${brand}`);
    return { score, verdict: "alias", reasons, aliasCandidate: brand };
  }
  if (input.tier === "A") {
    return nameMatch || vocabularyHits > 0
      ? { score, verdict: "confirmed", reasons, aliasCandidate: null }
      : { score, verdict: "ambiguous", reasons, aliasCandidate: null };
  }
  // Off the company's own domain: a name match alone is exactly the same-name trap.
  // With no vocabulary known for this company the terms cannot tell, so a name match is left for a person to judge.
  if (nameMatch && input.vocabulary?.length === 0) {
    reasons.push("No field terms known for this company: check the page is about the right one");
    return { score, verdict: "ambiguous", reasons, aliasCandidate: null };
  }
  if (!nameMatch || vocabularyHits === 0) {
    reasons.push(nameMatch ? "Name matches but no category terms: possibly a different company" : "No company name on the page");
    return { score, verdict: "rejected", reasons, aliasCandidate: null };
  }
  if (input.nameShared) {
    reasons.push("Other organisations share this name: check the page is about the right one");
    return { score, verdict: "ambiguous", reasons, aliasCandidate: null };
  }
  return input.reciprocal
    ? { score, verdict: "confirmed", reasons, aliasCandidate: null }
    : { score, verdict: "ambiguous", reasons, aliasCandidate: null };
}

export function decideApply(input: {
  tier: SourceTrustTier;
  verdict: IdentityVerdict;
  score: number;
  sourceClass: CiSourceClass;
  accessMode: CiScanManifestEntry["accessMode"];
  robotsAllowed: boolean;
  autoEnabledSoFar: number;
}): SourceApplyDecision {
  if (input.verdict === "rejected" || !input.robotsAllowed) return "ignore";
  if (
    input.tier === "A" &&
    input.verdict === "confirmed" &&
    input.score >= DISCOVERY_LIMITS.autoEnableMinScore &&
    input.accessMode === "collectable" &&
    AUTO_ENABLE_CLASSES.includes(input.sourceClass) &&
    input.autoEnabledSoFar < DISCOVERY_LIMITS.maxAutoEnabled
  ) {
    return "auto_enable";
  }
  return "review";
}


export function formatDiscoveryNote(input: { verdict: IdentityVerdict; score: number; reasons: string[]; auto: boolean }) {
  const prefix = input.auto ? "Auto-added by source discovery" : "Proposed by source discovery";
  return `${prefix} · identity ${input.verdict} (${input.score}) · ${input.reasons.join("; ")}`.slice(0, 500);
}
