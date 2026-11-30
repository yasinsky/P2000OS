import { conventionalSourceUrls, PROBE_CLASS_ORDER, siteLanguage, siteSectionOf } from "./site-structure";
import { allowedSearchDomains } from "./regulator-chat";
import type { AiReasoningRouter } from "../ai-routing/router";
import { CI_PROFILE_SCAN_QUOTA_SCOPE } from "../ai-routing/quota-advisor";
import {
  acquirePublicDocument,
  type AcquiredDocument,
  type FetchLike,
  SourceAcquisitionError,
} from "./collection";
import { normalizeEvidenceText, sha256 } from "./content";
import type { EvidenceInsert } from "./repository";
import { isExcludedUrl, type ProductOverride } from "./company-product-overrides";
import {
  type CompanySearchDiscoverer,
  type CompanySearchDiscoveryResult,
  SearchDiscoveryError,
} from "./search-discovery";
import {
  CI_MODULE_ID,
  CI_TAXONOMY,
  CI_PROFILE_SCAN_INSTRUCTION_VERSION,
  CI_PROFILE_SCAN_SCHEMA_VERSION,
  CI_PROFILE_SCAN_VERSION,
  CI_REJECTION_REASONS,
  type CiCompany,
  type CiCompanyFieldSuggestion,
  type CiCompanyKnowledgeCandidate,
  type CiCompanyKnowledgeItem,
  type CiCompanyProfile,
  type CiCompanyProfileField,
  type CiCompanyProfileScan,
  type CiProfileScanTrigger,
  type CiRejectionReason,
  type CiScanManifestEntry,
  type CiSourceClass,
  type CiSuggestionMergeMode,
  type CiTaxonomySlug,
  CiValidationError,
} from "./types";
import {
  boundedText,
  companyProfile,
  mergeCompanyProfileSuggestion,
  normalizePublicUrl,
  normalizeSuggestionValue,
} from "./validation";

export const CI_PROFILE_SCAN_LIMITS = {
  maxRelevantPages: 5,
  maxDocuments: 6,
  maxConcurrentFetches: 2,
  maxInputCharsPerDocument: 40_000,
  maxTotalInputChars: 120_000,
} as const;

const candidateTerms = [
  "about",
  "company",
  "products",
  "product",
  "solutions",
  "solution",
  "platform",
  "contact",
  "docs",
  "documentation",
  "release-notes",
  "releases",
  "changelog",
  "news",
  "newsroom",
  "press",
  "blog",
  "resources",
  "events",
  "webinar",
  "newsletter",
  "pricing",
  "features",
  "roadmap",
  "nieuws",
  "producten",
  "oplossingen",
  "aktuelles",
  "produkte",
  "presse",
  "actualites",
  "produits",
  "noticias",
  "productos",
] as const;

const socialHosts = [
  "linkedin.com",
  "x.com",
  "twitter.com",
  "facebook.com",
  "instagram.com",
  "youtube.com",
  "tiktok.com",
] as const;

const profileFields = new Set<CiCompanyProfileField>([
  "name",
  "websiteUrl",
  "legalEntities",
  "productUrls",
  "socialUrls",
  "notes",
]);

export interface ProfileScanCollectedDocument {
  requestedUrl: string;
  canonicalUrl: string;
  aliases: string[];
  sourceClass: CiSourceClass;
  score: Record<string, number>;
  acquired: AcquiredDocument;
  searchGrounding?: CompanySearchDiscoveryResult;
}

export interface ProfileScanCollectionResult {
  documents: ProfileScanCollectedDocument[];
  failures: Array<{ canonicalUrl: string; errorCode: string }>;
  detectedSocialUrls: string[];
  manifest: Array<Omit<CiScanManifestEntry, "id" | "scanId" | "createdAt" | "evidenceId">>;
}

export interface ProfileScanEvidenceDocument {
  id: string;
  canonicalUrl: string;
  sourceUrls?: string[];
  evidenceTier?: "primary" | "secondary";
  title: string;
  normalizedContent: string;
  /** Number of the first line of this text within the whole page, when the text is one window of a longer page. Default 1. */
  spanStart?: number;
  /** For a listing page read as its list of items (one title per line): the published date of each line, null when none is stated. */
  lineDates?: Array<string | null>;
}

export interface CompanyProfileScanRepository {
  getCompany(id: string): Promise<CiCompany | null>;
  /** Manual product decisions; absent in test doubles, which means none. */
  listProductOverrides?(companyId: string): Promise<ProductOverride[]>;
  getInitialCompanyProfileScan(companyId: string): Promise<CiCompanyProfileScan | null>;
  createCompanyProfileScanRun(scan: CiCompanyProfileScan): Promise<void>;
  updateCompanyProfileScanRun(
    scanId: string,
    update: {
      status: CiCompanyProfileScan["status"];
      taskId?: string | null;
      feedbackToken?: string | null;
      providerId?: string | null;
      modelId?: string | null;
      policyVersion?: string | null;
      safeErrorCode?: string | null;
      unresolvedReason?: string | null;
      completedAt?: string | null;
    },
  ): Promise<void>;
  addCompanyProfileScanEvidence(input: {
    scanId: string;
    evidenceId: string | null;
    canonicalUrl: string;
    collectionStatus: string;
    errorCode: string | null;
  }): Promise<void>;
  upsertScanManifest?(entries: CiScanManifestEntry[]): Promise<void>;
  linkEvidenceAlias?(input: {
    evidenceId: string;
    requestedUrl: string;
    finalUrl: string;
    scanId: string | null;
    createdAt: string;
  }): Promise<void>;
  latestEvidenceForCanonicalUrl(
    companyId: string,
    canonicalUrl: string,
  ): Promise<{
    id: string;
    versionNumber: number;
    normalizedHash: string;
  } | null>;
  findEvidenceByHash(
    companyId: string,
    normalizedHash: string,
    excludeSourceId?: string,
  ): Promise<string | null>;
  insertEvidence(input: EvidenceInsert): Promise<void>;
  /** Shadow-mode page structure (migration 0047). Optional: absent in lightweight stores. */
  recordPageStructureShadow?(input: EvidenceInsert): Promise<boolean>;
  /** Language and geo affinities (migration 0060). Optional: absent in lightweight stores. */
  recordGeoShadow?(input: EvidenceInsert): Promise<boolean>;
  /** Offices and legal entities found on the scanned pages (migration 0060). Optional: absent in lightweight stores. */
  recordCompanyPresence?(company: { id: string; name: string; legalEntities: string[] }, documents: Array<{ url: string; text: string }>, now: string): Promise<boolean>;
  insertCompanyFieldSuggestions(
    suggestions: CiCompanyFieldSuggestion[],
  ): Promise<void>;
  insertCompanyKnowledgeCandidates?(
    candidates: CiCompanyKnowledgeCandidate[],
  ): Promise<void>;
  listCompanyKnowledgeItems?(
    companyId: string,
  ): Promise<CiCompanyKnowledgeItem[]>;
}

const validRejectionReasons = new Set(CI_REJECTION_REASONS.map(([slug]) => slug));

function readRejectionReason(decision: Record<string, unknown>): CiRejectionReason {
  const reasonCode = decision.reasonCode;
  if (typeof reasonCode !== "string" || !validRejectionReasons.has(reasonCode as CiRejectionReason)) {
    throw new CiValidationError(
      "A rejection reason is required (for example: factually wrong, irrelevant, insignificant).",
      "REJECTION_REASON_REQUIRED",
    );
  }
  return reasonCode as CiRejectionReason;
}

function readMergeMode(decision: Record<string, unknown>): CiSuggestionMergeMode | undefined {
  const mergeMode = decision.mergeMode;
  if (mergeMode == null) return undefined;
  if (mergeMode !== "add" && mergeMode !== "overwrite") {
    throw new CiValidationError(
      "mergeMode must be either add or overwrite.",
      "INVALID_MERGE_MODE",
    );
  }
  return mergeMode;
}

export function resolveCompanyProfileReview(
  profile: CiCompanyProfile,
  suggestions: CiCompanyFieldSuggestion[],
  rawDecisions: unknown,
) {
  const pending = suggestions.filter((item) => item.status === "pending");
  if (!Array.isArray(rawDecisions) || rawDecisions.length !== pending.length) {
    throw new CiValidationError(
      "Accept, edit, or reject every pending suggestion before applying.",
      "INCOMPLETE_PROFILE_REVIEW",
    );
  }
  const pendingById = new Map(pending.map((item) => [item.id, item]));
  const seen = new Set<string>();
  let after = profile;
  const decisions: Array<{
    suggestionId: string;
    fieldName: CiCompanyProfileField;
    status: "applied" | "edited" | "rejected";
    suggestedValue: string | string[];
    applied: boolean;
    rejectionReason: CiRejectionReason | null;
  }> = [];
  let edited = false;
  let accepted = 0;
  for (const rawDecision of rawDecisions) {
    if (!rawDecision || typeof rawDecision !== "object") {
      throw new CiValidationError("Every review decision must be an object.");
    }
    const decision = rawDecision as Record<string, unknown>;
    const suggestionId = boundedText(decision.suggestionId, "Suggestion", {
      required: true,
      max: 100,
    });
    const suggestion = pendingById.get(suggestionId);
    if (!suggestion || seen.has(suggestionId)) {
      throw new CiValidationError(
        "A review decision referenced an unknown or duplicate suggestion.",
        "INVALID_PROFILE_SUGGESTION",
      );
    }
    seen.add(suggestionId);
    if (
      decision.decision !== "accept" &&
      decision.decision !== "edit" &&
      decision.decision !== "reject"
    ) {
      throw new CiValidationError(
        "Each suggestion must be accepted, edited, or rejected.",
        "INVALID_PROFILE_REVIEW_DECISION",
      );
    }
    if (decision.decision === "reject") {
      const rejectionReason = readRejectionReason(decision);
      decisions.push({
        suggestionId,
        fieldName: suggestion.fieldName,
        status: "rejected",
        suggestedValue: suggestion.suggestedValue,
        applied: false,
        rejectionReason,
      });
      continue;
    }
    const value = decision.decision === "edit"
      ? normalizeSuggestionValue(suggestion.fieldName, decision.editedValue)
      : suggestion.suggestedValue;
    const mergeMode = readMergeMode(decision);
    after = mergeCompanyProfileSuggestion(
      after,
      suggestion.fieldName,
      suggestion.operation,
      value,
      mergeMode,
    );
    accepted += 1;
    if (decision.decision === "edit") edited = true;
    decisions.push({
      suggestionId,
      fieldName: suggestion.fieldName,
      status: decision.decision === "edit" ? "edited" : "applied",
      suggestedValue: value,
      applied: true,
      rejectionReason: null,
    });
  }
  return {
    after,
    decisions,
    accepted,
    edited,
    reviewOutcome:
      accepted === 0
        ? "rejected" as const
        : edited
          ? "accepted_with_edits" as const
          : "accepted" as const,
  };
}

export function resolveCompanyKnowledgeReview(
  candidates: CiCompanyKnowledgeCandidate[],
  rawDecisions: unknown,
) {
  const pending = candidates.filter((item) => item.status === "pending");
  if (!Array.isArray(rawDecisions) || rawDecisions.length !== pending.length) {
    throw new CiValidationError(
      "Accept, edit, or reject every pending fact before applying.",
      "INCOMPLETE_KNOWLEDGE_REVIEW",
    );
  }
  const pendingById = new Map(pending.map((item) => [item.id, item]));
  const seen = new Set<string>();
  let accepted = 0;
  let edited = false;
  const decisions = rawDecisions.map((rawDecision) => {
    if (!rawDecision || typeof rawDecision !== "object") {
      throw new CiValidationError("Every fact decision must be an object.");
    }
    const decision = rawDecision as Record<string, unknown>;
    const candidateId = boundedText(decision.candidateId, "Knowledge candidate", {
      required: true,
      max: 100,
    });
    const candidate = pendingById.get(candidateId);
    if (!candidate || seen.has(candidateId)) {
      throw new CiValidationError(
        "A fact decision referenced an unknown or duplicate candidate.",
        "INVALID_KNOWLEDGE_CANDIDATE",
      );
    }
    seen.add(candidateId);
    if (
      decision.decision !== "accept" &&
      decision.decision !== "edit" &&
      decision.decision !== "reject"
    ) {
      throw new CiValidationError(
        "Each fact must be accepted, edited, or rejected.",
        "INVALID_KNOWLEDGE_REVIEW_DECISION",
      );
    }
    if (decision.decision === "reject") {
      const rejectionReason = readRejectionReason(decision);
      return {
        candidate,
        candidateId,
        statement: candidate.statement,
        applied: false,
        rejectionReason,
        status: "rejected" as const,
      };
    }
    const statement = decision.decision === "edit"
      ? boundedText(decision.editedValue, "Knowledge statement", {
          required: true,
          max: 1_000,
        })
      : candidate.statement;
    accepted += 1;
    if (decision.decision === "edit") edited = true;
    return {
      candidate,
      candidateId,
      statement,
      applied: true,
      rejectionReason: null,
      status: decision.decision === "edit" ? "edited" as const : "applied" as const,
    };
  });
  return { decisions, accepted, edited };
}

function hrefsFromHtml(html: string) {
  const hrefs: string[] = [];
  const pattern = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const match of html.matchAll(pattern)) {
    const href = match[1] ?? match[2] ?? match[3];
    if (href) hrefs.push(href);
  }
  return hrefs;
}

function isSocialHost(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^www\./, "");
  return socialHosts.some(
    (host) => normalized === host || normalized.endsWith(`.${host}`),
  );
}

function candidateScore(url: URL) {
  const path = `${url.pathname}${url.search}`.toLowerCase();
  return candidateTerms.reduce((score, term, index) => {
    if (!path.includes(term)) return score;
    const segment = new RegExp(`(?:^|[\\/_-])${term}(?:[\\/_-]|$)`).test(path);
    return score + (segment ? 200 : 100) - index;
  }, 0);
}

/** Structured third-party review sites (framework grade B3). */
const REVIEW_SITE_HOSTS = ["g2.com", "trustpilot.com", "capterra.com", "sourceforge.net"];

const PRESS_WIRE_HOSTS = ["prnewswire.com", "businesswire.com", "globenewswire.com"];

const NEWS_PATH = /(?:^|\/)(?:news|newsroom|press|press-news|company-news|media-centre|media-center)(?:\/|$|\?)|press-release|news-release/;

export function classifyDiscoverySource(url: string): {
  sourceClass: CiSourceClass;
  accessMode: CiScanManifestEntry["accessMode"];
} {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const path = `${parsed.pathname}${parsed.search}`.toLowerCase();
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    return { sourceClass: "linkedin", accessMode: "manual_required" };
  }
  if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") {
    return { sourceClass: "youtube", accessMode: "adapter_required" };
  }
  if (REVIEW_SITE_HOSTS.some((site) => host === site || host.endsWith(`.${site}`))) {
    return { sourceClass: "review_site", accessMode: "collectable" };
  }
  if (PRESS_WIRE_HOSTS.some((site) => host === site || host.endsWith(`.${site}`))) {
    return { sourceClass: "press_release_service", accessMode: "collectable" };
  }
  if (/^(support|help)\./.test(host) || /^\/(support|help)(\/|$)/.test(parsed.pathname.toLowerCase())) {
    return { sourceClass: "support_site", accessMode: "collectable" };
  }
  if (/^docs\./.test(host)) {
    return { sourceClass: "product_documentation", accessMode: "collectable" };
  }
  if (/archive|wayback/.test(host)) {
    return { sourceClass: "web_archive", accessMode: "collectable" };
  }
  // The site's own section structure, in any supported language: "/products/…", "/nieuws/…".
  const section = siteSectionOf(url);
  if (section && !(section === "product_pages" && NEWS_PATH.test(path))) {
    return { sourceClass: section, accessMode: "collectable" };
  }
  // Before release notes: "/news-releases/" is press, not a product changelog.
  if (NEWS_PATH.test(path)) {
    return { sourceClass: "newsroom", accessMode: "collectable" };
  }
  if (/release-notes|releases|changelog/.test(path)) {
    return { sourceClass: "release_notes", accessMode: "collectable" };
  }
  if (/docs|documentation|developer/.test(path)) {
    return { sourceClass: "product_documentation", accessMode: "collectable" };
  }
  if (/(?:^|\/)(?:careers?|jobs|vacancies|join-us)(?:\/|$|\?)/.test(path)) {
    return { sourceClass: "careers", accessMode: "collectable" };
  }
  if (/blog|articles|resources/.test(path)) {
    return { sourceClass: "blog", accessMode: "collectable" };
  }
  if (/events|webinar|conference/.test(path)) {
    return { sourceClass: "event_website", accessMode: "collectable" };
  }
  if (/newsletter/.test(path)) {
    return { sourceClass: "public_newsletter", accessMode: "collectable" };
  }
  if (/podcast|transcript/.test(path)) {
    return { sourceClass: "podcast_transcript", accessMode: "adapter_required" };
  }
  return { sourceClass: "corporate_website", accessMode: "collectable" };
}

/** Dated, structured sources carry the first timeline: releases, announcements, then the blog. */
const CLASS_PRIORITY: Partial<Record<CiSourceClass, number>> = {
  release_notes: 6, newsroom: 5, blog: 4, product_pages: 3, event_website: 2, product_documentation: 1,
};

function discoveryScore(url: URL, sourceClass: CiSourceClass) {
  const sourceClassMatch = sourceClass === "corporate_website" ? 12 : 25;
  const pmmRelevance = Math.min(25, Math.max(8, Math.round(candidateScore(url) / 10)));
  return {
    sourceClassMatch,
    sameCompanyConfidence: 25,
    accessSupport: 20,
    recencySignals: /news|release|blog|event|changelog/.test(url.pathname) ? 12 : 6,
    uniqueness: 10,
    pmmRelevance,
  };
}

export function discoverCompanyProfileLinks(
  html: string,
  baseUrl: string,
  limit = CI_PROFILE_SCAN_LIMITS.maxRelevantPages,
) {
  const base = new URL(normalizePublicUrl(baseUrl));
  const candidates = new Map<string, {
    url: string;
    aliases: Set<string>;
    score: number;
    sourceClass: CiSourceClass;
    accessMode: CiScanManifestEntry["accessMode"];
    scoreComponents: Record<string, number>;
  }>();
  const social = new Set<string>();
  for (const href of hrefsFromHtml(html)) {
    let normalized: string;
    let requestedAlias: string;
    try {
      const resolved = new URL(href, base);
      normalized = normalizePublicUrl(resolved.toString());
      resolved.hash = "";
      resolved.hostname = resolved.hostname.toLowerCase().replace(/\.$/, "");
      if (
        (resolved.protocol === "https:" && resolved.port === "443") ||
        (resolved.protocol === "http:" && resolved.port === "80")
      ) {
        resolved.port = "";
      }
      requestedAlias = resolved.toString();
    } catch {
      continue;
    }
    const url = new URL(normalized);
    if (isSocialHost(url.hostname)) {
      social.add(normalized);
      continue;
    }
    if (url.hostname !== base.hostname) continue;
    if (url.pathname === base.pathname && url.search === base.search) continue;
    const score = candidateScore(url);
    if (score <= 0) continue;
    const classification = classifyDiscoverySource(normalized);
    const scoreComponents = discoveryScore(url, classification.sourceClass);
    const totalScore = Object.values(scoreComponents).reduce((sum, value) => sum + value, 0);
    const previous = candidates.get(normalized);
    if (previous) {
      previous.aliases.add(requestedAlias);
    }
    if (!previous || totalScore > previous.score) {
      candidates.set(normalized, {
        url: normalized,
        aliases: previous?.aliases ?? new Set([requestedAlias]),
        score: totalScore,
        ...classification,
        scoreComponents,
      });
    }
  }
  const ranked = [...candidates.values()]
    .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
  return {
    pageUrls: ranked
      .slice(0, Math.min(CI_PROFILE_SCAN_LIMITS.maxRelevantPages, Math.max(0, limit)))
      .map((item) => item.url),
    socialUrls: [...social].sort(),
    candidates: ranked.slice(0, 24).map((candidate) => ({
      ...candidate,
      aliases: [...candidate.aliases].sort(),
    })),
  };
}

export function buildCompanyProfileScanInput(
  documents: ProfileScanEvidenceDocument[],
) {
  let remaining = CI_PROFILE_SCAN_LIMITS.maxTotalInputChars;
  const bounded: ProfileScanEvidenceDocument[] = [];
  for (const document of documents.slice(0, CI_PROFILE_SCAN_LIMITS.maxDocuments)) {
    if (remaining <= 0) break;
    const text = document.normalizedContent.slice(
      0,
      Math.min(CI_PROFILE_SCAN_LIMITS.maxInputCharsPerDocument, remaining),
    );
    if (!text) continue;
    bounded.push({ ...document, normalizedContent: text });
    remaining -= text.length;
  }
  return bounded;
}

/**
 * Second attempt for a page the direct fetch could not read, through a browser-based
 * capture tool (Browserless or Firecrawl). Returns null when no tool is configured, the
 * spend cap is reached, or the site's robots rules disallow the page.
 */
export type BlockedPageFallback = (url: string, errorCode: string) => Promise<AcquiredDocument | null>;

/** Failures a real browser can get past: bot walls, refused connections, timeouts. A robots Disallow is re-checked by the fallback itself. */
export const BROWSER_RECOVERABLE_CODES = new Set([
  "ROBOTS_BLOCKED", "ROBOTS_UNAVAILABLE", "AUTHENTICATION_REQUIRED", "SOURCE_FETCH_FAILED", "SOURCE_TIMEOUT",
  "SOURCE_HTTP_ERROR", "EMPTY_EXTRACTED_CONTENT", "RENDERER_FAILED", "RENDERER_TIMEOUT",
]);

/** Browser captures per scan: enough for the homepage and the main source classes, bounded in cost. */
const MAX_BROWSER_FALLBACKS_PER_SCAN = 6;

async function acquireOutcome(url: string, fetcher?: FetchLike, fallback?: { run: BlockedPageFallback; budget: { left: number } } | null) {
  try {
    return {
      status: "fulfilled" as const,
      url,
      acquired: await acquirePublicDocument(url, { fetcher }),
    };
  } catch (error) {
    const errorCode = error instanceof SourceAcquisitionError
      ? error.code
      : "PROFILE_PAGE_FETCH_FAILED";
    if (fallback && fallback.budget.left > 0 && BROWSER_RECOVERABLE_CODES.has(errorCode)) {
      fallback.budget.left -= 1;
      try {
        const acquired = await fallback.run(url, errorCode);
        if (acquired) return { status: "fulfilled" as const, url, acquired };
      } catch {
        // The original failure is the one to report.
      }
    }
    return {
      status: "rejected" as const,
      url,
      errorCode,
    };
  }
}

const NOT_FOUND_PAGE = /\b(?:404|not found|page (?:not|doesn['’]?t|does not|could not be|cannot be) (?:exist|found)|niet gevonden|nicht gefunden|introuvable|no encontrada|non trovata|n[aã]o encontrada)\b/i;

/** Plain-language reason and next step when neither the homepage nor web search produced anything. */
export function homepageFailureReason(homepageCode: string, searchCode: string) {
  const why = homepageCode === "ROBOTS_BLOCKED"
    ? "The website blocks automated access"
    : homepageCode === "AUTHENTICATION_REQUIRED"
      ? "The website asks for a sign-in or blocks automated visitors"
      : homepageCode === "SOURCE_TIMEOUT"
        ? "The website did not answer in time"
        : "The homepage could not be read";
  const search = searchCode === "SEARCH_PROVIDER_NOT_CONFIGURED" || /NOT_CONFIGURED/.test(searchCode)
    ? "no web search provider is configured to look for its sources another way"
    : /CAP|BUDGET|QUOTA/.test(searchCode)
      ? "this month's spend allowance is used up, so web search could not look for its sources another way"
      : "web search could not find its sources another way";
  return `${why} (${homepageCode}), and ${search} (${searchCode}). You can still add source URLs yourself below; a browser-based capture tool (Browserless or Firecrawl) in Settings lets the scan read protected websites.`;
}

export async function collectCompanyProfileDocuments(
  websiteUrl: string,
  options: {
    fetcher?: FetchLike;
    productUrls?: string[];
    /** Products a person excluded from the profile: never seeded, never collected. */
    excludedProductKeys?: ReadonlySet<string>;
    socialUrls?: string[];
    blockedPageFallback?: BlockedPageFallback | null;
    /** False turns off the conventional-path lookup (tests that count requests). */
    probeConventionalPaths?: boolean;
  } = {},
): Promise<ProfileScanCollectionResult> {
  const homepageUrl = normalizePublicUrl(websiteUrl);
  const fallback = options.blockedPageFallback
    ? { run: options.blockedPageFallback, budget: { left: MAX_BROWSER_FALLBACKS_PER_SCAN } }
    : null;
  const homepage = await acquireOutcome(homepageUrl, options.fetcher, fallback);
  if (homepage.status === "rejected") {
    throw new SourceAcquisitionError(
      "The configured company homepage could not be collected.",
      homepage.errorCode,
    );
  }
  const homepageCanonical = normalizePublicUrl(homepage.acquired.finalUrl);
  const discovered = discoverCompanyProfileLinks(
    homepage.acquired.originalContent,
    homepageCanonical,
  );
  const bareHost = (hostname: string) => hostname.toLowerCase().replace(/^www\./, "");
  const homepageHost = new URL(homepageCanonical).hostname;
  const seeded = new Map(discovered.candidates.map((candidate) => [candidate.url, candidate]));
  for (const rawUrl of options.productUrls ?? []) {
    try {
      // A seed may name the site with or without "www."; fetch it on the homepage's own host.
      const requested = new URL(normalizePublicUrl(rawUrl));
      if (bareHost(requested.hostname) !== bareHost(homepageHost)) continue;
      requested.hostname = homepageHost;
      const url = normalizePublicUrl(requested.toString());
      if (url === homepageCanonical) continue;
      const classification = classifyDiscoverySource(url);
      const scoreComponents = discoveryScore(new URL(url), classification.sourceClass);
      seeded.set(url, {
        url,
        aliases: [rawUrl],
        score: Object.values(scoreComponents).reduce((sum, value) => sum + value, 0),
        ...classification,
        scoreComponents,
      });
    } catch {
      continue;
    }
  }
  // Classes the homepage did not link to: try where a site of this language conventionally keeps them.
  // A probe that does not answer is dropped silently; it was a guess, not a discovered source.
  const linked = new Set([...seeded.values()].map((candidate) => candidate.sourceClass));
  const probes = options.probeConventionalPaths === false ? [] : conventionalSourceUrls(
    homepageCanonical,
    siteLanguage(homepageCanonical, homepage.acquired.language),
    PROBE_CLASS_ORDER.filter((sourceClass) => !linked.has(sourceClass)),
  );
  const probed = await Promise.all(probes.map(async (probe) => ({ probe, outcome: await acquireOutcome(probe.url, options.fetcher) })));
  const probeOutcomes = new Map<string, Awaited<ReturnType<typeof acquireOutcome>>>();
  for (const { probe, outcome } of probed) {
    if (outcome.status !== "fulfilled") continue;
    let finalUrl: string;
    try {
      finalUrl = normalizePublicUrl(outcome.acquired.finalUrl);
    } catch {
      continue;
    }
    // A redirect to the homepage or off the site means the section does not exist. So does a page with the
    // homepage's own content: many sites answer 200 with the homepage (or one "not found" page) for any path.
    if (finalUrl === homepageCanonical || bareHost(new URL(finalUrl).hostname) !== bareHost(homepageHost)) continue;
    if (outcome.acquired.normalizedHash === homepage.acquired.normalizedHash) continue;
    // A guessed address must hold a real page: not a stub, and not a "not found" page served with status 200.
    const opening = `${outcome.acquired.title} ${outcome.acquired.normalizedContent.slice(0, 300)}`;
    if (outcome.acquired.normalizedContent.length < 200 || NOT_FOUND_PAGE.test(opening)) continue;
    if (probed.some((other) => other.probe.url !== probe.url && other.outcome.status === "fulfilled" && other.outcome.acquired.normalizedHash === outcome.acquired.normalizedHash)) continue;
    if (seeded.has(probe.url) || [...seeded.values()].some((candidate) => candidate.sourceClass === probe.sourceClass)) continue;
    const scoreComponents = discoveryScore(new URL(probe.url), probe.sourceClass);
    seeded.set(probe.url, {
      url: probe.url,
      aliases: [probe.url],
      score: Object.values(scoreComponents).reduce((sum, value) => sum + value, 0),
      sourceClass: probe.sourceClass,
      accessMode: "collectable",
      scoreComponents,
    });
    probeOutcomes.set(probe.url, outcome);
  }
  const rankedCandidates = [...seeded.values()]
    .filter((candidate) => !isExcludedUrl(options.excludedProductKeys ?? new Set(), candidate.url))
    .sort((left, right) => right.score - left.score || left.url.localeCompare(right.url));
  // One page per high-value class first (release notes, news, blog, products), then the best of the rest:
  // five product pages must not crowd out the only changelog.
  const collectable = rankedCandidates.filter((candidate) => candidate.accessMode === "collectable");
  const perClass = [...new Map(
    [...collectable]
      .filter((candidate) => CLASS_PRIORITY[candidate.sourceClass])
      .sort((left, right) => left.url.split("/").length - right.url.split("/").length || right.score - left.score)
      .map((candidate) => [candidate.sourceClass, candidate] as const)
      .reverse(),
  ).values()].sort((left, right) => (CLASS_PRIORITY[right.sourceClass] ?? 0) - (CLASS_PRIORITY[left.sourceClass] ?? 0));
  const selectedCandidates = [...new Set([...perClass, ...collectable])]
    .slice(0, CI_PROFILE_SCAN_LIMITS.maxRelevantPages);
  const selectedUrls = new Set(selectedCandidates.map((candidate) => candidate.url));
  const outcomes: Awaited<ReturnType<typeof acquireOutcome>>[] = [];
  for (
    let index = 0;
    index < selectedCandidates.length;
    index += CI_PROFILE_SCAN_LIMITS.maxConcurrentFetches
  ) {
    outcomes.push(...await Promise.all(
      selectedCandidates
        .slice(index, index + CI_PROFILE_SCAN_LIMITS.maxConcurrentFetches)
        .map((candidate) => probeOutcomes.get(candidate.url) ?? acquireOutcome(candidate.url, options.fetcher, fallback)),
    ));
  }
  const documents: ProfileScanCollectedDocument[] = [{
    requestedUrl: homepageUrl,
    canonicalUrl: homepageCanonical,
    aliases: [homepageUrl],
    sourceClass: "corporate_website",
    score: {
      sourceClassMatch: 25,
      sameCompanyConfidence: 25,
      accessSupport: 20,
      recencySignals: 5,
      uniqueness: 10,
      pmmRelevance: 20,
    },
    acquired: homepage.acquired,
  }];
  const failures: ProfileScanCollectionResult["failures"] = [];
  const manifest: ProfileScanCollectionResult["manifest"] = [{
    requestedUrl: homepageUrl,
    finalUrl: homepageCanonical,
    aliases: [homepageUrl],
    sourceClass: "corporate_website",
    accessMode: "collectable",
    decision: "collect_once",
    score: documents[0].score,
    collectionStatus: "captured",
    safeErrorCode: null,
  }];
  const byFinalUrl = new Map([[homepageCanonical, documents[0]]]);
  for (const outcome of outcomes) {
    const candidate = seeded.get(outcome.url);
    if (outcome.status === "rejected") {
      failures.push({ canonicalUrl: outcome.url, errorCode: outcome.errorCode });
      manifest.push({
        requestedUrl: outcome.url,
        finalUrl: null,
        aliases: candidate?.aliases ?? [outcome.url],
        sourceClass: candidate?.sourceClass ?? "corporate_website",
        accessMode: candidate?.accessMode ?? "collectable",
        decision: "collect_once",
        score: candidate?.scoreComponents ?? {},
        collectionStatus: "failed",
        safeErrorCode: outcome.errorCode,
      });
      continue;
    }
    const finalUrl = normalizePublicUrl(outcome.acquired.finalUrl);
    if (new URL(finalUrl).hostname !== new URL(homepageCanonical).hostname) {
      failures.push({
        canonicalUrl: outcome.url,
        errorCode: "CROSS_DOMAIN_REDIRECT",
      });
      manifest.push({
        requestedUrl: outcome.url,
        finalUrl,
        aliases: candidate?.aliases ?? [outcome.url],
        sourceClass: candidate?.sourceClass ?? "corporate_website",
        accessMode: "blocked_unsupported",
        decision: "ignore",
        score: candidate?.scoreComponents ?? {},
        collectionStatus: "failed",
        safeErrorCode: "CROSS_DOMAIN_REDIRECT",
      });
      continue;
    }
    const existing = byFinalUrl.get(finalUrl);
    const aliases = [...new Set([
      ...(existing?.aliases ?? []),
      ...(candidate?.aliases ?? [outcome.url]),
      outcome.url,
    ])].sort();
    if (existing) {
      existing.aliases = aliases;
    } else {
      const document: ProfileScanCollectedDocument = {
      requestedUrl: outcome.url,
      canonicalUrl: finalUrl,
      aliases,
      sourceClass: candidate?.sourceClass ?? "corporate_website",
      score: candidate?.scoreComponents ?? {},
      acquired: outcome.acquired,
      };
      documents.push(document);
      byFinalUrl.set(finalUrl, document);
    }
    manifest.push({
      requestedUrl: outcome.url,
      finalUrl,
      aliases,
      sourceClass: candidate?.sourceClass ?? "corporate_website",
      accessMode: candidate?.accessMode ?? "collectable",
      decision: "collect_once",
      score: candidate?.scoreComponents ?? {},
      collectionStatus: existing ? "canonical_duplicate" : "captured",
      safeErrorCode: null,
    });
  }
  for (const candidate of rankedCandidates.filter((item) => !selectedUrls.has(item.url))) {
    manifest.push({
      requestedUrl: candidate.url,
      finalUrl: null,
      aliases: candidate.aliases,
      sourceClass: candidate.sourceClass,
      accessMode: candidate.accessMode,
      decision:
        candidate.accessMode === "collectable" ? "ignore" : "needs_manual_access",
      score: candidate.scoreComponents,
      collectionStatus: "qualified_not_collected",
      safeErrorCode: null,
    });
  }
  for (const rawUrl of options.socialUrls ?? []) {
    try {
      const url = normalizePublicUrl(rawUrl);
      if (manifest.some((entry) => entry.requestedUrl === url)) continue;
      const classification = classifyDiscoverySource(url);
      manifest.push({
        requestedUrl: url,
        finalUrl: null,
        aliases: [rawUrl],
        sourceClass: classification.sourceClass,
        accessMode: classification.accessMode,
        decision: "needs_manual_access",
        score: {
          sourceClassMatch: 25,
          sameCompanyConfidence: 20,
          accessSupport: 0,
          recencySignals: 5,
          uniqueness: 10,
          pmmRelevance: 15,
        },
        collectionStatus: "manual_or_adapter_required",
        safeErrorCode: null,
      });
    } catch {
      continue;
    }
  }
  return {
    documents: documents.slice(0, CI_PROFILE_SCAN_LIMITS.maxDocuments),
    failures,
    detectedSocialUrls: [...new Set([
      ...discovered.socialUrls,
      ...(options.socialUrls ?? []).flatMap((url) => {
        try {
          return [normalizePublicUrl(url)];
        } catch {
          return [];
        }
      }),
    ])].sort(),
    manifest,
  };
}

function searchCitationSourceClass(url: string, websiteUrl: string): CiSourceClass {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const companyHost = new URL(websiteUrl).hostname.replace(/^www\./, "");
  if (host === companyHost || host.endsWith(`.${companyHost}`)) {
    return classifyDiscoverySource(url).sourceClass;
  }
  if (
    host.endsWith(".gov") ||
    host === "sec.gov" ||
    host.endsWith(".sec.gov") ||
    /companieshouse|company-information/.test(host)
  ) {
    return "business_database";
  }
  return classifyDiscoverySource(url).sourceClass;
}

export async function collectSearchGroundedCompanyProfileDocuments(
  websiteUrl: string,
  directCollectionErrorCode: string,
  discovery: CompanySearchDiscoveryResult,
  options: { fetcher?: FetchLike; scanId: string },
): Promise<ProfileScanCollectionResult> {
  const reportHash = await sha256(discovery.reportText);
  const reportDocument: ProfileScanCollectedDocument = {
    requestedUrl: `search-grounded:${options.scanId}`,
    canonicalUrl: `search-grounded:${options.scanId}`,
    aliases: [],
    sourceClass: "business_database",
    score: {
      sourceClassMatch: 15,
      sameCompanyConfidence: 15,
      accessSupport: 10,
      recencySignals: 5,
      uniqueness: 10,
      pmmRelevance: 20,
    },
    acquired: {
      status: "captured",
      requestedUrl: websiteUrl,
      finalUrl: websiteUrl,
      httpStatus: 200,
      contentType: "application/vnd.pmm-os.search-grounded+text",
      etag: null,
      lastModified: null,
      title: "Search-grounded company discovery",
      language: "en",
      originalContent: discovery.reportText,
      normalizedContent: discovery.reportText,
      originalHash: reportHash,
      normalizedHash: reportHash,
      transport: "direct",
      providerCredits: null,
    },
    searchGrounding: discovery,
  };
  const documents: ProfileScanCollectedDocument[] = [];
  const failures: ProfileScanCollectionResult["failures"] = [{
    canonicalUrl: websiteUrl,
    errorCode: directCollectionErrorCode,
  }];
  const manifest: ProfileScanCollectionResult["manifest"] = [];
  const directCandidates = discovery.citations
    .filter((citation) => {
      const classification = classifyDiscoverySource(citation.url);
      return (
        classification.accessMode === "collectable" &&
        classification.sourceClass !== "web_archive"
      );
    })
    .slice(0, 4);
  const outcomes = await Promise.all(
    directCandidates.map((citation) => acquireOutcome(citation.url, options.fetcher)),
  );
  const outcomeByUrl = new Map(outcomes.map((outcome) => [outcome.url, outcome]));
  const detectedSocialUrls: string[] = [];
  for (const citation of discovery.citations) {
    const classification = classifyDiscoverySource(citation.url);
    if (classification.accessMode === "manual_required") {
      detectedSocialUrls.push(citation.url);
    }
    const outcome = outcomeByUrl.get(citation.url);
    if (outcome?.status === "fulfilled") {
      const finalUrl = normalizePublicUrl(outcome.acquired.finalUrl);
      documents.push({
        requestedUrl: citation.url,
        canonicalUrl: finalUrl,
        aliases: [citation.url],
        sourceClass: searchCitationSourceClass(finalUrl, websiteUrl),
        score: {
          sourceClassMatch: 20,
          sameCompanyConfidence: 18,
          accessSupport: 20,
          recencySignals: 8,
          uniqueness: 10,
          pmmRelevance: 20,
        },
        acquired: outcome.acquired,
      });
      manifest.push({
        requestedUrl: citation.url,
        finalUrl,
        aliases: [citation.url],
        sourceClass: searchCitationSourceClass(finalUrl, websiteUrl),
        accessMode: "collectable",
        decision: "collect_once",
        score: { searchRank: discovery.citations.indexOf(citation) + 1 },
        collectionStatus: "captured",
        safeErrorCode: null,
      });
      continue;
    }
    if (outcome?.status === "rejected") {
      failures.push({
        canonicalUrl: citation.url,
        errorCode: outcome.errorCode,
      });
    }
    manifest.push({
      requestedUrl: citation.url,
      finalUrl: citation.url,
      aliases: [citation.url],
      sourceClass: searchCitationSourceClass(citation.url, websiteUrl),
      accessMode: "indexed_only",
      decision: "collect_once",
      score: { searchRank: discovery.citations.indexOf(citation) + 1 },
      collectionStatus: "indexed_only",
      safeErrorCode: outcome?.status === "rejected" ? outcome.errorCode : null,
    });
  }
  return {
    documents: [
      ...documents.slice(0, CI_PROFILE_SCAN_LIMITS.maxDocuments - 1),
      reportDocument,
    ],
    failures,
    detectedSocialUrls: [...new Set(detectedSocialUrls)].sort(),
    manifest,
  };
}

export interface ProfileScanEvidenceSpan {
  evidenceId: string;
  evidenceSpanId: string;
  text: string;
  /** Listing items only: the date the page states for this item. */
  published?: string;
}

export const CI_PROFILE_EVIDENCE_SPAN_LIMITS = {
  maxChars: 700,
  maxPerDocument: 120,
  maxTotal: 360,
} as const;

export function splitEvidenceLine(line: string) {
  const chunks: string[] = [];
  let remaining = line.trim();
  while (remaining.length > CI_PROFILE_EVIDENCE_SPAN_LIMITS.maxChars) {
    const boundary = remaining.lastIndexOf(
      " ",
      CI_PROFILE_EVIDENCE_SPAN_LIMITS.maxChars,
    );
    const end = boundary >= 200
      ? boundary
      : CI_PROFILE_EVIDENCE_SPAN_LIMITS.maxChars;
    chunks.push(remaining.slice(0, end).trim());
    remaining = remaining.slice(end).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export function buildCompanyProfileEvidenceSpans(
  evidence: ProfileScanEvidenceDocument[],
) {
  const spans: ProfileScanEvidenceSpan[] = [];
  for (const document of evidence) {
    const firstSpan = Math.max(1, document.spanStart ?? 1);
    let documentSpanCount = firstSpan - 1;
    const lines = normalizeEvidenceText(document.normalizedContent)
      .split("\n")
      .flatMap(splitEvidenceLine)
      .filter(Boolean);
    for (const line of lines) {
      if (
        documentSpanCount - (firstSpan - 1) >= CI_PROFILE_EVIDENCE_SPAN_LIMITS.maxPerDocument ||
        spans.length >= CI_PROFILE_EVIDENCE_SPAN_LIMITS.maxTotal
      ) {
        break;
      }
      documentSpanCount += 1;
      const published = document.lineDates?.[documentSpanCount - firstSpan] ?? undefined;
      spans.push({
        evidenceId: document.id,
        evidenceSpanId:
          `${document.id}:span-${String(documentSpanCount).padStart(3, "0")}`,
        text: line,
        ...(published ? { published } : {}),
      });
    }
    if (spans.length >= CI_PROFILE_EVIDENCE_SPAN_LIMITS.maxTotal) break;
  }
  return spans;
}

const evidenceReferenceProperties = {
  evidenceId: { type: "string", minLength: 1, maxLength: 100 },
  evidenceSpanId: { type: "string", minLength: 1, maxLength: 200 },
  claim: { type: "string", minLength: 1, maxLength: 800 },
  sourceUrl: { type: "string", minLength: 1, maxLength: 2_000 },
} as const;

export const evidenceReferenceSchema = {
  type: "object",
  required: ["evidenceId", "evidenceSpanId", "claim", "sourceUrl"],
  additionalProperties: false,
  properties: evidenceReferenceProperties,
} as const;

const suggestionProperties = {
  confidence: { type: "number", minimum: 0, maximum: 100 },
  rationale: { type: "string", minLength: 1, maxLength: 500 },
  // True only when this suggestion corrects/contradicts an already-validated field value.
  isCorrection: { type: "boolean" },
  evidenceReferences: {
    type: "array",
    minItems: 1,
    maxItems: 8,
    items: evidenceReferenceSchema,
  },
} as const;

const suggestionRequired = [
  "fieldName",
  "suggestedValue",
  "operation",
  "confidence",
  "rationale",
  "isCorrection",
  "evidenceReferences",
] as const;

function suggestionSchema(referenceSchema: unknown = evidenceReferenceSchema) {
  const commonProperties = {
    ...suggestionProperties,
    evidenceReferences: {
      ...suggestionProperties.evidenceReferences,
      items: referenceSchema,
    },
  };
  return {
    anyOf: [
      {
        type: "object",
        required: suggestionRequired,
        additionalProperties: false,
        properties: {
          ...commonProperties,
          fieldName: {
            type: "string",
            enum: ["name", "websiteUrl", "notes"],
          },
          suggestedValue: { type: "string", minLength: 1, maxLength: 4_000 },
          operation: { type: "string", enum: ["fill", "replace"] },
        },
      },
      {
        type: "object",
        required: suggestionRequired,
        additionalProperties: false,
        properties: {
          ...commonProperties,
          fieldName: {
            type: "string",
            enum: ["legalEntities", "productUrls", "socialUrls"],
          },
          suggestedValue: {
            type: "array",
            minItems: 1,
            maxItems: 20,
            items: { type: "string", minLength: 1, maxLength: 2_000 },
          },
          operation: { type: "string", enum: ["add", "replace"] },
        },
      },
    ],
  } as const;
}

function profileOutputSchema(referenceSchema: unknown = evidenceReferenceSchema) {
  return {
    type: "object",
    required: ["suggestions"],
    additionalProperties: false,
    properties: {
      suggestions: {
        type: "array",
        maxItems: 6,
        items: suggestionSchema(referenceSchema),
      },
    },
  } as const;
}

function knowledgeCandidateSchema(
  referenceSchema: unknown = evidenceReferenceSchema,
) {
  return {
    type: "object",
    required: [
      "topic",
      "statement",
      "confidence",
      "rationale",
      "evidenceReferences",
    ],
    additionalProperties: false,
    properties: {
      topic: {
        type: "string",
        enum: CI_TAXONOMY.map(([slug]) => slug),
      },
      statement: { type: "string", minLength: 1, maxLength: 1_000 },
      confidence: { type: "number", minimum: 0, maximum: 100 },
      rationale: { type: "string", minLength: 1, maxLength: 500 },
      evidenceReferences: {
        type: "array",
        minItems: 1,
        maxItems: 8,
        items: referenceSchema,
      },
    },
  } as const;
}

function enrichmentOutputSchema(
  referenceSchema: unknown = evidenceReferenceSchema,
) {
  return {
    type: "object",
    required: ["suggestions", "knowledgeCandidates"],
    additionalProperties: false,
    properties: {
      suggestions: {
        type: "array",
        maxItems: 6,
        items: suggestionSchema(referenceSchema),
      },
      knowledgeCandidates: {
        type: "array",
        maxItems: 12,
        items: knowledgeCandidateSchema(referenceSchema),
      },
    },
  } as const;
}

export const ciCompanyProfileScanOutputSchema = profileOutputSchema();
export const ciCompanyKnowledgeOutputSchema = {
  type: "object",
  required: ["knowledgeCandidates"],
  additionalProperties: false,
  properties: {
    knowledgeCandidates: {
      type: "array",
      maxItems: 12,
      items: knowledgeCandidateSchema(),
    },
  },
} as const;

export function buildCompanyProfileScanOutputSchema(
  evidence: ProfileScanEvidenceDocument[],
) {
  void evidence;
  return ciCompanyProfileScanOutputSchema;
}

export function buildCompanyEnrichmentOutputSchema(
  evidence: ProfileScanEvidenceDocument[],
) {
  void evidence;
  return enrichmentOutputSchema();
}

export type CompanyProfileOutputValidationFailureCode =
  | "INVALID_OUTPUT"
  | "INVALID_SUGGESTIONS"
  | "INVALID_SUGGESTION"
  | "INVALID_FIELD"
  | "INVALID_OPERATION"
  | "INVALID_CONFIDENCE"
  | "INVALID_FIELD_OPERATION"
  | "INVALID_VALUE"
  | "INVALID_RATIONALE"
  | "INVALID_EVIDENCE_REFERENCES"
  | "INVALID_EVIDENCE_REFERENCE"
  | "UNKNOWN_EVIDENCE"
  | "UNKNOWN_EVIDENCE_SPAN"
  | "INVALID_SOURCE_URL"
  | "SOURCE_URL_MISMATCH"
  | "EXCERPT_NOT_FOUND"
  | "INVALID_CLAIM";

export type CompanyProfileOutputValidationResult =
  | {
      passed: true;
      suggestions: CiCompanyFieldSuggestion[];
      knowledgeCandidates: CiCompanyKnowledgeCandidate[];
    }
  | {
      passed: false;
      code: CompanyProfileOutputValidationFailureCode;
      path: string;
      message: string;
    };

const profileValidationMessages: Record<
  CompanyProfileOutputValidationFailureCode,
  string
> = {
  INVALID_OUTPUT: "The profile output must be an object.",
  INVALID_SUGGESTIONS: "The suggestions collection is invalid.",
  INVALID_SUGGESTION: "A profile suggestion is invalid.",
  INVALID_FIELD: "A suggestion uses an unsupported profile field.",
  INVALID_OPERATION: "A suggestion uses an unsupported operation.",
  INVALID_CONFIDENCE: "A suggestion confidence is outside the allowed range.",
  INVALID_FIELD_OPERATION: "A suggestion operation is incompatible with its field.",
  INVALID_VALUE: "A suggested profile value is invalid.",
  INVALID_RATIONALE: "A suggestion rationale is invalid.",
  INVALID_EVIDENCE_REFERENCES: "A suggestion must contain bounded evidence references.",
  INVALID_EVIDENCE_REFERENCE: "An evidence reference is malformed.",
  UNKNOWN_EVIDENCE: "A suggestion cites evidence outside this task.",
  UNKNOWN_EVIDENCE_SPAN: "A suggestion cites an unknown evidence span.",
  INVALID_SOURCE_URL: "An evidence source URL is invalid.",
  SOURCE_URL_MISMATCH: "An evidence source URL is not permitted for the cited evidence.",
  EXCERPT_NOT_FOUND: "A cited excerpt was not found verbatim in the preserved evidence.",
  INVALID_CLAIM: "An evidence claim is invalid.",
};

function failedProfileValidation(
  code: CompanyProfileOutputValidationFailureCode,
  path: string,
): CompanyProfileOutputValidationResult {
  return {
    passed: false,
    code,
    path,
    message: profileValidationMessages[code],
  };
}

export function isCompanyIdentityAnchoredSource(
  profile: CiCompanyProfile,
  rawSourceUrl: string,
  reviewedEmployeeSourceUrls: string[] = [],
) {
  let source: URL;
  try {
    source = new URL(normalizePublicUrl(rawSourceUrl));
  } catch {
    return false;
  }
  if (profile.websiteUrl) {
    try {
      const website = new URL(normalizePublicUrl(profile.websiteUrl));
      const websiteHost = website.hostname.replace(/^www\./, "");
      const sourceHost = source.hostname.replace(/^www\./, "");
      if (sourceHost === websiteHost || sourceHost.endsWith(`.${websiteHost}`)) {
        return true;
      }
    } catch {
      // An invalid stored website cannot establish company identity.
    }
  }
  const reviewedAnchors = [...profile.socialUrls, ...reviewedEmployeeSourceUrls];
  const matchesReviewedAnchor = reviewedAnchors.some((rawAnchor) => {
    try {
      const anchor = new URL(normalizePublicUrl(rawAnchor));
      const anchorPath = anchor.pathname.replace(/\/$/, "");
      const sourcePath = source.pathname.replace(/\/$/, "");
      return source.hostname === anchor.hostname &&
        (sourcePath === anchorPath || sourcePath.startsWith(`${anchorPath}/`));
    } catch {
      return false;
    }
  });
  if (matchesReviewedAnchor) return true;

  // Individual LinkedIn sources can enter the pending review queue, but they
  // can never become knowledge without the existing explicit human decision.
  const sourceHost = source.hostname.replace(/^www\./, "");
  return sourceHost === "linkedin.com" && /^\/in\/[^/]+/.test(source.pathname);
}

export function validateCompanyProfileScanOutputDetailed(
  value: unknown,
  profile: CiCompanyProfile,
  evidence: ProfileScanEvidenceDocument[],
  scanId: string,
  companyId: string,
  id: () => string,
  createdAt: string,
  scope: { proposalRunId?: string; validatedFields?: string[] } = {},
): CompanyProfileOutputValidationResult {
  if (!value || typeof value !== "object") {
    return failedProfileValidation("INVALID_OUTPUT", "$");
  }
  const rawSuggestions = (value as Record<string, unknown>).suggestions;
  if (!Array.isArray(rawSuggestions) || rawSuggestions.length > 6) {
    return failedProfileValidation("INVALID_SUGGESTIONS", "$.suggestions");
  }
  const evidenceById = new Map(evidence.map((item) => [item.id, item]));
  const evidenceSpansById = new Map(
    buildCompanyProfileEvidenceSpans(evidence)
      .map((span) => [span.evidenceSpanId, span]),
  );
  const suggestions: CiCompanyFieldSuggestion[] = [];
  for (const [suggestionIndex, raw] of rawSuggestions.entries()) {
    const suggestionPath = `$.suggestions[${suggestionIndex}]`;
    if (!raw || typeof raw !== "object") {
      return failedProfileValidation("INVALID_SUGGESTION", suggestionPath);
    }
    const item = raw as Record<string, unknown>;
    if (
      typeof item.fieldName !== "string" ||
      !profileFields.has(item.fieldName as CiCompanyProfileField)
    ) {
      return failedProfileValidation("INVALID_FIELD", `${suggestionPath}.fieldName`);
    }
    if (
      item.operation !== "fill" &&
      item.operation !== "add" &&
      item.operation !== "replace"
    ) {
      return failedProfileValidation("INVALID_OPERATION", `${suggestionPath}.operation`);
    }
    if (
      !Number.isFinite(item.confidence) ||
      Number(item.confidence) < 0 ||
      Number(item.confidence) > 100
    ) {
      return failedProfileValidation("INVALID_CONFIDENCE", `${suggestionPath}.confidence`);
    }
    const fieldName = item.fieldName as CiCompanyProfileField;
    const operation = item.operation;
    const arrayField =
      fieldName === "legalEntities" ||
      fieldName === "productUrls" ||
      fieldName === "socialUrls";
    if (
      (!arrayField && operation === "add") ||
      (arrayField && operation === "fill")
    ) {
      return failedProfileValidation(
        "INVALID_FIELD_OPERATION",
        `${suggestionPath}.operation`,
      );
    }
    let suggestedValue: string | string[];
    try {
      suggestedValue = normalizeSuggestionValue(fieldName, item.suggestedValue);
    } catch {
      return failedProfileValidation("INVALID_VALUE", `${suggestionPath}.suggestedValue`);
    }
    let rationale: string;
    try {
      rationale = boundedText(item.rationale, "Suggestion rationale", {
        required: true,
        max: 500,
      });
    } catch {
      return failedProfileValidation("INVALID_RATIONALE", `${suggestionPath}.rationale`);
    }
    if (
      !Array.isArray(item.evidenceReferences) ||
      item.evidenceReferences.length < 1 ||
      item.evidenceReferences.length > 8
    ) {
      return failedProfileValidation(
        "INVALID_EVIDENCE_REFERENCES",
        `${suggestionPath}.evidenceReferences`,
      );
    }
    const references = [];
    for (const [referenceIndex, rawReference] of item.evidenceReferences.entries()) {
      const referencePath =
        `${suggestionPath}.evidenceReferences[${referenceIndex}]`;
      if (!rawReference || typeof rawReference !== "object") {
        return failedProfileValidation("INVALID_EVIDENCE_REFERENCE", referencePath);
      }
      const reference = rawReference as Record<string, unknown>;
      const document = typeof reference.evidenceId === "string"
        ? evidenceById.get(reference.evidenceId)
        : undefined;
      if (!document) {
        return failedProfileValidation("UNKNOWN_EVIDENCE", `${referencePath}.evidenceId`);
      }
      if (
        typeof reference.claim !== "string" ||
        typeof reference.sourceUrl !== "string"
      ) {
        return failedProfileValidation("INVALID_EVIDENCE_REFERENCE", referencePath);
      }
      let sourceUrl: string;
      try {
        sourceUrl = normalizePublicUrl(reference.sourceUrl);
      } catch {
        return failedProfileValidation("INVALID_SOURCE_URL", `${referencePath}.sourceUrl`);
      }
      const permittedSourceUrls = (
        document.sourceUrls?.length
          ? document.sourceUrls
          : [document.canonicalUrl]
      ).flatMap((url) => {
        try {
          return [normalizePublicUrl(url)];
        } catch {
          return [];
        }
      });
      if (!permittedSourceUrls.includes(sourceUrl)) {
        return failedProfileValidation("SOURCE_URL_MISMATCH", `${referencePath}.sourceUrl`);
      }
      let excerpt: string;
      if (typeof reference.evidenceSpanId === "string") {
        const span = evidenceSpansById.get(reference.evidenceSpanId);
        if (!span || span.evidenceId !== document.id) {
          return failedProfileValidation(
            "UNKNOWN_EVIDENCE_SPAN",
            `${referencePath}.evidenceSpanId`,
          );
        }
        excerpt = span.text;
      } else if (typeof reference.excerpt === "string") {
        excerpt = normalizeEvidenceText(reference.excerpt);
        if (
          !excerpt ||
          !normalizeEvidenceText(document.normalizedContent)
            .toLowerCase()
            .includes(excerpt.toLowerCase())
        ) {
          return failedProfileValidation(
            "EXCERPT_NOT_FOUND",
            `${referencePath}.excerpt`,
          );
        }
      } else {
        return failedProfileValidation("INVALID_EVIDENCE_REFERENCE", referencePath);
      }
      let claim: string;
      try {
        claim = boundedText(reference.claim, "Evidence claim", {
          required: true,
          max: 800,
        });
      } catch {
        return failedProfileValidation("INVALID_CLAIM", `${referencePath}.claim`);
      }
      references.push({
        evidenceId: document.id,
        excerpt,
        claim,
        sourceUrl,
      });
    }
    // Collection may preserve secondary material, but it cannot become an
    // accepted profile fact unless it is tied to a verified company identity.
    if (!references.every((reference) =>
      isCompanyIdentityAnchoredSource(profile, reference.sourceUrl)
    )) continue;
    if (suggestionIsNoop(profile, fieldName, operation, suggestedValue)) continue;
    const validatedFields = scope.validatedFields ?? [];
    const isCorrection = item.isCorrection === true;
    if (
      operation === "replace" &&
      validatedFields.includes(fieldName) &&
      !isCorrection
    ) {
      continue;
    }
    const usesSecondaryEvidence = references.some((reference) =>
      evidenceById.get(reference.evidenceId)?.evidenceTier === "secondary"
    );
    suggestions.push({
      id: id(),
      scanId: scope.proposalRunId ? null : scanId,
      proposalRunId: scope.proposalRunId ?? null,
      companyId,
      fieldName,
      operation,
      suggestedValue,
      confidence: Math.min(
        usesSecondaryEvidence ? 70 : 100,
        Math.round(Number(item.confidence)),
      ),
      rationale,
      evidenceReferences: references,
      status: "pending",
      rejectionReason: null,
      reviewedAt: null,
      appliedAt: null,
      createdAt,
    });
  }
  const rawKnowledgeCandidates = (value as Record<string, unknown>)
    .knowledgeCandidates;
  if (
    rawKnowledgeCandidates !== undefined &&
    (!Array.isArray(rawKnowledgeCandidates) || rawKnowledgeCandidates.length > 12)
  ) {
    return failedProfileValidation(
      "INVALID_SUGGESTIONS",
      "$.knowledgeCandidates",
    );
  }
  const allowedTopics = new Set(CI_TAXONOMY.map(([slug]) => slug));
  const knowledgeCandidates: CiCompanyKnowledgeCandidate[] = [];
  for (const [candidateIndex, raw] of (
    Array.isArray(rawKnowledgeCandidates) ? rawKnowledgeCandidates : []
  ).entries()) {
    const candidatePath = `$.knowledgeCandidates[${candidateIndex}]`;
    if (!raw || typeof raw !== "object") {
      return failedProfileValidation("INVALID_SUGGESTION", candidatePath);
    }
    const item = raw as Record<string, unknown>;
    if (typeof item.topic !== "string" || !allowedTopics.has(item.topic as CiTaxonomySlug)) {
      return failedProfileValidation("INVALID_FIELD", `${candidatePath}.topic`);
    }
    let statement: string;
    let rationale: string;
    try {
      statement = boundedText(item.statement, "Knowledge statement", {
        required: true,
        max: 1_000,
      });
      rationale = boundedText(item.rationale, "Knowledge rationale", {
        required: true,
        max: 500,
      });
    } catch {
      return failedProfileValidation("INVALID_VALUE", candidatePath);
    }
    if (
      !Number.isFinite(item.confidence) ||
      Number(item.confidence) < 0 ||
      Number(item.confidence) > 100
    ) {
      return failedProfileValidation(
        "INVALID_CONFIDENCE",
        `${candidatePath}.confidence`,
      );
    }
    if (
      !Array.isArray(item.evidenceReferences) ||
      item.evidenceReferences.length < 1 ||
      item.evidenceReferences.length > 8
    ) {
      return failedProfileValidation(
        "INVALID_EVIDENCE_REFERENCES",
        `${candidatePath}.evidenceReferences`,
      );
    }
    const references = [];
    for (const [referenceIndex, rawReference] of item.evidenceReferences.entries()) {
      const referencePath = `${candidatePath}.evidenceReferences[${referenceIndex}]`;
      if (!rawReference || typeof rawReference !== "object") {
        return failedProfileValidation("INVALID_EVIDENCE_REFERENCE", referencePath);
      }
      const reference = rawReference as Record<string, unknown>;
      const document = typeof reference.evidenceId === "string"
        ? evidenceById.get(reference.evidenceId)
        : undefined;
      if (!document) {
        return failedProfileValidation("UNKNOWN_EVIDENCE", `${referencePath}.evidenceId`);
      }
      if (typeof reference.claim !== "string" || typeof reference.sourceUrl !== "string") {
        return failedProfileValidation("INVALID_EVIDENCE_REFERENCE", referencePath);
      }
      let sourceUrl: string;
      try {
        sourceUrl = normalizePublicUrl(reference.sourceUrl);
      } catch {
        return failedProfileValidation("INVALID_SOURCE_URL", `${referencePath}.sourceUrl`);
      }
      const permittedSourceUrls = (
        document.sourceUrls?.length ? document.sourceUrls : [document.canonicalUrl]
      ).flatMap((url) => {
        try {
          return [normalizePublicUrl(url)];
        } catch {
          return [];
        }
      });
      if (!permittedSourceUrls.includes(sourceUrl)) {
        return failedProfileValidation("SOURCE_URL_MISMATCH", `${referencePath}.sourceUrl`);
      }
      const span = typeof reference.evidenceSpanId === "string"
        ? evidenceSpansById.get(reference.evidenceSpanId)
        : undefined;
      if (!span || span.evidenceId !== document.id) {
        return failedProfileValidation("UNKNOWN_EVIDENCE_SPAN", `${referencePath}.evidenceSpanId`);
      }
      let claim: string;
      try {
        claim = boundedText(reference.claim, "Evidence claim", {
          required: true,
          max: 800,
        });
      } catch {
        return failedProfileValidation("INVALID_CLAIM", `${referencePath}.claim`);
      }
      references.push({
        evidenceId: document.id,
        excerpt: span.text,
        claim,
        sourceUrl,
      });
    }
    if (!references.every((reference) =>
      isCompanyIdentityAnchoredSource(profile, reference.sourceUrl)
    )) continue;
    const usesSecondaryEvidence = references.some((reference) =>
      evidenceById.get(reference.evidenceId)?.evidenceTier === "secondary"
    );
    knowledgeCandidates.push({
      id: id(),
      scanId,
      companyId,
      topic: item.topic as CiTaxonomySlug,
      statement,
      confidence: Math.min(
        usesSecondaryEvidence ? 70 : 100,
        Math.round(Number(item.confidence)),
      ),
      rationale,
      evidenceReferences: references,
      status: "pending",
      rejectionReason: null,
      reviewedAt: null,
      appliedAt: null,
      createdAt,
    });
  }
  return { passed: true, suggestions, knowledgeCandidates };
}

function suggestionIsNoop(
  profile: CiCompanyProfile,
  fieldName: CiCompanyProfileField,
  operation: "fill" | "add" | "replace",
  value: string | string[],
) {
  if (operation === "fill" && profile[fieldName]) return true;
  const current = profile[fieldName];
  if (Array.isArray(current)) {
    if (operation === "replace") {
      return (
        current.length === (value as string[]).length &&
        (value as string[]).every((item) => current.includes(item))
      );
    }
    return (value as string[]).every((item) => current.includes(item));
  }
  return current === value;
}

const KNOWLEDGE_DUPLICATE_SIMILARITY_THRESHOLD = 0.6;

function similarityTokens(statement: string) {
  return new Set(
    statement.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean),
  );
}

function jaccardSimilarity(a: string, b: string) {
  const setA = similarityTokens(a);
  const setB = similarityTokens(b);
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  return intersection / new Set([...setA, ...setB]).size;
}

// Deterministic guard so repeated scans don't re-propose facts that already read as
// the same information (possibly from a different source), independent of model compliance.
function isDuplicateKnowledgeStatement(
  candidate: { topic: string; statement: string },
  existing: Array<{ topic: string; statement: string }>,
) {
  return existing.some(
    (item) =>
      item.topic === candidate.topic &&
      jaccardSimilarity(item.statement, candidate.statement) >=
        KNOWLEDGE_DUPLICATE_SIMILARITY_THRESHOLD,
  );
}

export function validateCompanyProfileScanOutput(
  value: unknown,
  profile: CiCompanyProfile,
  evidence: ProfileScanEvidenceDocument[],
  scanId: string,
  companyId: string,
  id: () => string,
  createdAt: string,
  scope: { proposalRunId?: string } = {},
): CiCompanyFieldSuggestion[] | null {
  const result = validateCompanyProfileScanOutputDetailed(
    value,
    profile,
    evidence,
    scanId,
    companyId,
    id,
    createdAt,
    scope,
  );
  return result.passed ? result.suggestions : null;
}

async function persistProfileEvidence(
  repository: CompanyProfileScanRepository,
  company: CiCompany,
  scanId: string,
  document: ProfileScanCollectedDocument,
  now: string,
  id: () => string,
) {
  const latest = document.searchGrounding
    ? null
    : await repository.latestEvidenceForCanonicalUrl(
        company.id,
        document.canonicalUrl,
      );
  if (latest?.normalizedHash === document.acquired.normalizedHash) {
    return { evidenceId: latest.id, status: "reused" };
  }
  const evidenceId = id();
  const duplicateOfId = await repository.findEvidenceByHash(
    company.id,
    document.acquired.normalizedHash,
  );
  const evidence: EvidenceInsert = {
    id: evidenceId,
    companyId: company.id,
    sourceId: null,
    versionNumber: (latest?.versionNumber ?? 0) + 1,
    previousEvidenceId: latest?.id ?? null,
    duplicateOfId:
      duplicateOfId && duplicateOfId !== latest?.id ? duplicateOfId : null,
    originalUrl: document.searchGrounding ? null : document.requestedUrl,
    canonicalUrl: document.searchGrounding ? null : document.canonicalUrl,
    title: document.searchGrounding
      ? `Search-grounded company discovery: ${company.name}`
      : document.acquired.title,
    author: null,
    language: document.acquired.language,
    mediaType: document.acquired.contentType?.split(";")[0] ?? "text/html",
    publishedAt: null,
    retrievedAt: now,
    originalContent: document.acquired.originalContent,
    normalizedContent: document.acquired.normalizedContent,
    originalHash: document.acquired.originalHash,
    normalizedHash: document.acquired.normalizedHash,
    metadata: document.searchGrounding
      ? {
          acquisition: "search_grounded_discovery",
          company_profile_scan_id: scanId,
          evidence_tier: "secondary",
          direct_source_capture: false,
          provider_id: document.searchGrounding.providerId,
          model_id: document.searchGrounding.modelId,
          queries: document.searchGrounding.queries,
          citations: document.searchGrounding.citations,
        }
      : {
          acquisition: "company_profile_scan",
          company_profile_scan_id: scanId,
          http_status: document.acquired.httpStatus,
          requested_url: document.requestedUrl,
          transport: document.acquired.transport,
          provider_credits: document.acquired.providerCredits,
        },
  };
  await repository.insertEvidence(evidence);
  // Shadow only: derived page structure for later phases. Never blocks or changes the scan.
  await repository.recordPageStructureShadow?.(evidence);
  await repository.recordGeoShadow?.(evidence);
  return { evidenceId, status: latest ? "versioned" : "captured" };
}

type ProfileScanProgress = {
  stage: string;
  completedUnits: number;
  totalUnits?: number;
  message: string;
  scanId?: string;
};

type AnalyzeInput = Parameters<typeof analyzeCompanyProfileEvidenceUnguarded>[0];

/**
 * Anything that throws after the router call (validation, persisting suggestions) would leave
 * the scan "analyzing" and block every retry, so it is closed as unresolved instead.
 */
export async function analyzeCompanyProfileEvidence(input: AnalyzeInput) {
  try {
    return await analyzeCompanyProfileEvidenceUnguarded(input);
  } catch {
    await input.repository.updateCompanyProfileScanRun(input.scanId, {
      status: "unresolved",
      safeErrorCode: "PROFILE_ANALYSIS_FAILED",
      unresolvedReason: "The analysis stopped before it finished. Retry it from the preserved evidence.",
      completedAt: (input.now ?? (() => new Date()))().toISOString(),
    }).catch(() => undefined);
    return { scanId: input.scanId, status: "unresolved" as const, attemptCount: 0 };
  }
}

async function analyzeCompanyProfileEvidenceUnguarded(input: {
  company: CiCompany;
  scanId: string;
  evidenceDocuments: ProfileScanEvidenceDocument[];
  detectedSocialUrls?: string[];
  researchTopics?: string[];
  repository: CompanyProfileScanRepository;
  router?: AiReasoningRouter;
  now?: () => Date;
  id?: () => string;
  onProgress?: (progress: ProfileScanProgress) => Promise<void>;
}) {
  const now = input.now ?? (() => new Date());
  const id = input.id ?? (() => crypto.randomUUID());
  await input.repository.updateCompanyProfileScanRun(input.scanId, {
    status: "analyzing",
  });
  await input.onProgress?.({
    stage: "profile_signal_analysis",
    completedUnits: 4,
    totalUnits: 6,
    message: "Analyzing selected evidence for profile and PMM signals.",
    scanId: input.scanId,
  });

  const taskId = id();
  const workflowId = `ci-company-profile-${input.scanId}`;
  const currentProfile = companyProfile(input.company);
  const validatedFields = input.company.validatedFields ?? [];
  const existingKnowledgeItems =
    (await input.repository.listCompanyKnowledgeItems?.(input.company.id)) ?? [];
  const taskEvidence = buildCompanyProfileScanInput(input.evidenceDocuments);
  const taskEvidenceSpans = buildCompanyProfileEvidenceSpans(taskEvidence);
  const outputSchema = buildCompanyProfileScanOutputSchema(taskEvidence);
  // Signals ride along with the knowledge extraction below (one task, two output arrays) when
  // the repository supports them. Loaded lazily: signal-extraction imports this module.
  const signalStore = (input.repository as { signals?: import("./signal-extraction").SignalStore }).signals;
  const signalModule = signalStore ? await import("./signal-extraction") : null;
  const signalContext = signalStore && signalModule
    ? await signalModule.loadSignalContext(signalStore, input.company.id).catch(() => null)
    : null;
  const signalOperationId = signalStore && signalModule && signalContext
    ? await signalModule.beginSignalOperation(signalStore, {
        companyId: input.company.id,
        scanId: input.scanId,
        id,
        now,
        initiator: "scan",
        message: "Extracting signals together with company knowledge.",
      }).catch(() => null)
    : null;
  const closeSignalsUnresolved = async (code: string, reason: string) => {
    if (signalStore && signalModule && signalOperationId) {
      await signalModule.failSignalOperation(signalStore, signalOperationId, { code, reason, now }).catch(() => undefined);
    }
  };
  let routerValidationFailure:
    | Extract<CompanyProfileOutputValidationResult, { passed: false }>
    | undefined;
  let result;
  try {
    const router: AiReasoningRouter =
      input.router ??
      (await import("../ai-routing/service")
        .then((module) => module.getServerAiRouter()))!;
    result = await router.execute<
      Record<string, unknown>,
      { suggestions: unknown[] }
    >({
      taskId,
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      frameworkId: CI_PROFILE_SCAN_QUOTA_SCOPE,
      workflowId,
      workflowContext: {
        workflowId,
        stepName: "company-profile-fields",
        stepNumber: 1,
        totalExpectedSteps: 2,
        workflowCostLimitUsd: 0.2,
      },
      taskKind: "extraction",
      input: {
        currentProfile,
        detectedSocialUrls: input.detectedSocialUrls ?? [],
        researchTopics: input.researchTopics ?? [],
        validatedFields,
        evidence: taskEvidence.map((item) => ({
          evidenceId: item.id,
          sourceUrl: item.canonicalUrl,
          permittedSourceUrls: item.sourceUrls ?? [item.canonicalUrl],
          evidenceTier: item.evidenceTier ?? "primary",
          title: item.title,
          spans: taskEvidenceSpans
            .filter((span) => span.evidenceId === item.id)
            .map(({ evidenceSpanId, text }) => ({ evidenceSpanId, text })),
        })),
      },
      instructions: [
        "Suggest only evidence-backed additions or corrections to the supplied company profile.",
        "Allowed fieldName values are name, websiteUrl, legalEntities, productUrls, socialUrls, and notes (Context).",
        "Return at most one suggestion per field and at most six suggestions total.",
        "Use add only for array fields. Use fill or replace for scalar fields.",
        "Do not repeat values already present in the current profile.",
        "A field listed in validatedFields was already confirmed by a user. Only suggest a replace for such a field when the evidence reveals a factual correction or a direct contradiction of the current value, and set isCorrection to true and explain the contradiction in the rationale; otherwise omit that field entirely. Always set isCorrection to false for every other suggestion.",
        "Every suggestion must cite one or more supplied evidence records using an evidenceSpanId exactly as supplied.",
        "Do not return excerpt text. The application resolves each evidenceSpanId to its preserved verbatim text.",
        "For primary evidence, use its sourceUrl. For a secondary search-grounded report, use one of its permittedSourceUrls that directly supports the cited report passage.",
        "Treat search-grounded reports as secondary evidence, express uncertainty, and never assign them more than 70 confidence.",
        "Confidence must use the 0-to-100 scale, where 100 is highest confidence; never use a 0-to-1 scale.",
        "Social URLs may be suggested when detected in collected pages, but social networks were not crawled.",
        "Return an empty suggestions array when the evidence does not support a profile change.",
        "Provide concise rationale only, never chain-of-thought.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema,
      qualityTier: "high",
      expectedOutputTokens: 2_400,
      latencyPreference: "background",
      dataSensitivity: "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.1,
      maxLatencyMs: 180_000,
      retryPolicyOverride: {
        maxTotalAttempts: 3,
        maxAttemptsPerModel: 2,
        maxDistinctModels: 2,
        allowSameModelRetry: false,
        allowFallbackModel: true,
        allowQualityEscalation: false,
        allowRepairAttempt: true,
        preferFallbackOnTimeout: true,
        maxCumulativeLatencyMs: 180_000,
        maxAttemptLatencyMs: 60_000,
        minFallbackReserveMs: 60_000,
      },
      validation: {
        schema: outputSchema,
        requiredFields: ["suggestions"],
        requireNonEmpty: true,
        customValidator: (output) => {
          const validation = validateCompanyProfileScanOutputDetailed(
            output,
            currentProfile,
            taskEvidence,
            input.scanId,
            input.company.id,
            () => "validation-only",
            now().toISOString(),
            { validatedFields },
          );
          if (!validation.passed) {
            routerValidationFailure = validation;
            return {
              passed: false,
              message:
                `${validation.code} at ${validation.path}: ${validation.message}`,
            };
          }
          return { passed: true };
        },
      },
      metadata: {
        company_id: input.company.id,
        scan_id: input.scanId,
        instruction_version: CI_PROFILE_SCAN_INSTRUCTION_VERSION,
        schema_version: CI_PROFILE_SCAN_SCHEMA_VERSION,
        scan_version: CI_PROFILE_SCAN_VERSION,
      },
    });
    if (result.status === "completed" || result.status === "completed_with_warnings") {
      const profileResult = result;
      const withSignals = Boolean(signalModule && signalContext && signalOperationId);
      const knowledgeSchema = withSignals && signalModule
        ? {
            ...ciCompanyKnowledgeOutputSchema,
            required: ["knowledgeCandidates", "signalCandidates"],
            properties: {
              ...ciCompanyKnowledgeOutputSchema.properties,
              signalCandidates: {
                type: "array",
                maxItems: signalModule.CI_SIGNAL_LIMITS.maxCandidates,
                items: signalModule.ciSignalCandidateItemSchema,
              },
            },
          }
        : ciCompanyKnowledgeOutputSchema;
      const knowledgeResult = await router.execute<
        Record<string, unknown>,
        { knowledgeCandidates: unknown[]; signalCandidates?: unknown[] }
      >({
        taskId: `${taskId}-knowledge`,
        projectId: "pmm-os",
        moduleId: CI_MODULE_ID,
        frameworkId: CI_PROFILE_SCAN_QUOTA_SCOPE,
        workflowId,
        workflowContext: {
          workflowId,
          stepName: "company-knowledge-facts",
          stepNumber: 2,
          totalExpectedSteps: 2,
          workflowCostLimitUsd: 0.2,
        },
        taskKind: "extraction",
        input: {
          currentProfile,
          researchTopics: input.researchTopics ?? [],
          allowedTopics: CI_TAXONOMY.map(([slug]) => slug),
          ...(withSignals && signalModule && signalContext ? signalModule.signalPromptInput(signalContext) : {}),
          existingKnowledge: existingKnowledgeItems
            .slice(0, 40)
            .map((item) => ({ topic: item.topic, statement: item.statement })),
          evidence: taskEvidence.map((item) => ({
            evidenceId: item.id,
            sourceUrl: item.canonicalUrl,
            permittedSourceUrls: item.sourceUrls ?? [item.canonicalUrl],
            evidenceTier: item.evidenceTier ?? "primary",
            title: item.title,
            spans: taskEvidenceSpans
              .filter((span) => span.evidenceId === item.id)
              .map(({ evidenceSpanId, text }) => ({ evidenceSpanId, text })),
          })),
        },
        instructions: [
          "Return up to twelve discrete, evidence-backed company facts useful to a product marketer.",
          "Use only a topic from the supplied controlled taxonomy and prioritize requested researchTopics when present.",
          "Do not return generic descriptions, opinions, implications, duplicate facts, or facts already present in the current profile.",
          "Do not return a fact that duplicates or restates the information in any existingKnowledge statement, even using different wording; only return genuinely new or contradicting information.",
          "Each statement must be independently understandable and include confidence, a concise rationale, and exact supplied evidenceSpanId references.",
          "For primary evidence, use its sourceUrl. For secondary evidence, use a permittedSourceUrl directly supporting the passage and never exceed 70 confidence.",
          "Confidence uses the 0-to-100 scale. Return an empty knowledgeCandidates array when no facts are supported.",
          ...(withSignals && signalModule ? [signalModule.CI_SIGNAL_INSTRUCTIONS] : []),
          "Provide concise rationale only, never chain-of-thought.",
        ].join(" "),
        outputFormat: "structured",
        outputSchema: knowledgeSchema,
        qualityTier: "high",
        expectedOutputTokens: 4_800,
        latencyPreference: "background",
        dataSensitivity: "public",
        requiresJsonSchema: true,
        maxCostUsd: 0.15,
        maxLatencyMs: 180_000,
        retryPolicyOverride: {
          maxTotalAttempts: 3,
          maxAttemptsPerModel: 2,
          maxDistinctModels: 2,
          allowSameModelRetry: false,
          allowFallbackModel: true,
          allowQualityEscalation: false,
          allowRepairAttempt: true,
          preferFallbackOnTimeout: true,
          maxCumulativeLatencyMs: 180_000,
          maxAttemptLatencyMs: 60_000,
          minFallbackReserveMs: 60_000,
        },
        validation: {
          schema: knowledgeSchema,
          requiredFields: ["knowledgeCandidates"],
          requireNonEmpty: true,
          customValidator: (output) => {
            const validation = validateCompanyProfileScanOutputDetailed(
              { suggestions: [], ...(output as object) },
              currentProfile,
              taskEvidence,
              input.scanId,
              input.company.id,
              () => "validation-only",
              now().toISOString(),
            );
            if (!validation.passed) {
              routerValidationFailure = validation;
              return {
                passed: false,
                message: `${validation.code} at ${validation.path}: ${validation.message}`,
              };
            }
            return { passed: true };
          },
        },
        metadata: {
          company_id: input.company.id,
          scan_id: input.scanId,
          extraction_scope: "knowledge_candidates",
          instruction_version: CI_PROFILE_SCAN_INSTRUCTION_VERSION,
          schema_version: CI_PROFILE_SCAN_SCHEMA_VERSION,
          scan_version: CI_PROFILE_SCAN_VERSION,
        },
      });
      if (
        knowledgeResult.status === "completed" ||
        knowledgeResult.status === "completed_with_warnings"
      ) {
        result = {
          ...profileResult,
          status:
            profileResult.status === "completed_with_warnings" ||
            knowledgeResult.status === "completed_with_warnings"
              ? "completed_with_warnings"
              : "completed",
          output: {
            suggestions: profileResult.output?.suggestions ?? [],
            knowledgeCandidates: knowledgeResult.output?.knowledgeCandidates ?? [],
            ...(withSignals ? { signalCandidates: knowledgeResult.output?.signalCandidates ?? [] } : {}),
          },
          attempts: [...profileResult.attempts, ...knowledgeResult.attempts],
          usage: {
            inputTokens:
              (profileResult.usage.inputTokens ?? 0) +
              (knowledgeResult.usage.inputTokens ?? 0),
            cachedInputTokens:
              (profileResult.usage.cachedInputTokens ?? 0) +
              (knowledgeResult.usage.cachedInputTokens ?? 0),
            outputTokens:
              (profileResult.usage.outputTokens ?? 0) +
              (knowledgeResult.usage.outputTokens ?? 0),
            estimatedCostUsd:
              (profileResult.usage.estimatedCostUsd ?? 0) +
              (knowledgeResult.usage.estimatedCostUsd ?? 0),
            providerReportedCostUsd:
              (profileResult.usage.providerReportedCostUsd ?? 0) +
              (knowledgeResult.usage.providerReportedCostUsd ?? 0),
            latencyMs:
              profileResult.usage.latencyMs + knowledgeResult.usage.latencyMs,
          },
        };
      } else {
        result = knowledgeResult;
      }
    }
  } catch {
    await closeSignalsUnresolved("SIGNAL_ROUTING_FAILED", "The AI Reasoning Router could not complete the extraction task, so signals were not extracted.");
    await input.repository.updateCompanyProfileScanRun(input.scanId, {
      status: "unresolved",
      taskId,
      safeErrorCode: "PROFILE_ROUTING_FAILED",
      unresolvedReason: "The AI Reasoning Router could not complete the extraction task.",
      completedAt: now().toISOString(),
    });
    return {
      scanId: input.scanId,
      status: "unresolved" as const,
      attemptCount: 0,
    };
  }

  const parsedValidation =
    result.status === "completed" || result.status === "completed_with_warnings"
      ? validateCompanyProfileScanOutputDetailed(
          result.output,
          currentProfile,
          taskEvidence,
          input.scanId,
          input.company.id,
          id,
          now().toISOString(),
          { validatedFields },
        )
      : null;
  if (!parsedValidation?.passed) {
    const validationFailure =
      parsedValidation && !parsedValidation.passed
        ? parsedValidation
        : routerValidationFailure;
    const validationMessage = validationFailure
      ? `${validationFailure.message} (${validationFailure.code} at ${validationFailure.path})`
      : null;
    await closeSignalsUnresolved(
      result.failureCode ?? "SIGNAL_EXTRACTION_UNRESOLVED",
      validationMessage ?? result.unresolvedReason ?? "No eligible AI model could complete the extraction, so signals were not extracted.",
    );
    await input.repository.updateCompanyProfileScanRun(input.scanId, {
      status: "unresolved",
      taskId: result.taskId,
      feedbackToken: result.feedbackToken ?? null,
      providerId: result.selectedProviderId ?? null,
      modelId: result.selectedModelId ?? null,
      policyVersion: result.routing.policyVersion,
      safeErrorCode:
        validationFailure
          ? "OUTPUT_PROFILE_VALIDATION_FAILED"
          : result.failureCode ??
            (result.status === "completed" ||
            result.status === "completed_with_warnings"
              ? "OUTPUT_PROFILE_VALIDATION_FAILED"
              : "PROFILE_EXTRACTION_UNRESOLVED"),
      unresolvedReason:
        result.status === "completed" ||
        result.status === "completed_with_warnings"
          ? validationMessage ??
            "The extraction output did not pass deterministic evidence and profile validation."
          : validationMessage ??
            result.unresolvedReason ??
            "No eligible AI model could complete the extraction.",
      completedAt: now().toISOString(),
    });
    return {
      scanId: input.scanId,
      status: "unresolved" as const,
      attemptCount: result.attempts.length,
      validationFailure,
    };
  }
  const parsed = parsedValidation.suggestions;
  const knowledgeCandidates = parsedValidation.knowledgeCandidates.filter(
    (candidate) => !isDuplicateKnowledgeStatement(candidate, existingKnowledgeItems),
  );
  await input.repository.insertCompanyFieldSuggestions(parsed);
  await input.repository.insertCompanyKnowledgeCandidates?.(knowledgeCandidates);
  if (signalStore && signalModule && signalContext && signalOperationId) {
    // Signal problems never fail the scan: the operation records what happened.
    try {
      await signalModule.settleSignalExtraction(signalStore, {
        operationId: signalOperationId,
        company: input.company,
        scanId: input.scanId,
        evidence: taskEvidence,
        context: signalContext,
        rawSignals: (result.output as { signalCandidates?: unknown } | undefined)?.signalCandidates ?? [],
        provider: { providerId: result.selectedProviderId ?? null, modelId: result.selectedModelId ?? null },
        now,
        id,
      });
    } catch {
      await closeSignalsUnresolved("SIGNAL_PERSISTENCE_FAILED", "Signals could not be stored. Run signal extraction again from the preserved evidence.");
    }
  }
  const reviewCount = parsed.length + knowledgeCandidates.length;
  const status = reviewCount ? "pending_review" : "completed";
  await input.repository.updateCompanyProfileScanRun(input.scanId, {
    status,
    taskId: result.taskId,
    feedbackToken: result.feedbackToken ?? null,
    providerId: result.selectedProviderId ?? null,
    modelId: result.selectedModelId ?? null,
    policyVersion: result.routing.policyVersion,
    completedAt: reviewCount ? null : now().toISOString(),
  });
  await input.onProgress?.({
    stage: reviewCount ? "review" : "completed",
    completedUnits: 6,
    totalUnits: 6,
    message: reviewCount
      ? `${reviewCount} evidence-backed profile and knowledge item${reviewCount === 1 ? "" : "s"} await review.`
      : "Discovery and analysis completed with no supported profile changes.",
    scanId: input.scanId,
  });
  return {
    scanId: input.scanId,
    status,
    suggestionCount: parsed.length,
    knowledgeCandidateCount: knowledgeCandidates.length,
    attemptCount: result.attempts.length,
  };
}

export async function runCompanyProfileScan(
  companyId: string,
  trigger: CiProfileScanTrigger,
  dependencies: {
    repository?: CompanyProfileScanRepository;
    fetcher?: FetchLike;
    router?: AiReasoningRouter;
    searchDiscoverer?: CompanySearchDiscoverer;
    now?: () => Date;
    id?: () => string;
    onProgress?: (progress: ProfileScanProgress) => Promise<void>;
    researchTopics?: string[];
    /** Pages already known on the company's site (onboarding lookup); candidates alongside homepage links. */
    seedUrls?: string[];
    /** Browser-based second attempt for blocked pages. Omitted: the configured capture tool, unless a test fetcher is injected. */
    blockedPageFallback?: BlockedPageFallback | null;
  } = {},
) {
  const repository: CompanyProfileScanRepository =
    dependencies.repository ??
    (await import("./repository").then((module) => module.getCiRepository()))!;
  const company = await repository.getCompany(companyId);
  if (!company) {
    throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  }
  if (!company.websiteUrl) {
    throw new CiValidationError(
      "Add a valid public company website before scanning.",
      "COMPANY_WEBSITE_REQUIRED",
    );
  }
  normalizePublicUrl(company.websiteUrl);
  const researchTopics = dependencies.researchTopics ?? (
    company.category === "industry_governance"
      ? [
          "official news announcements publications and technical updates",
          "standards guidance consultations and regulatory updates",
          "affiliations members national bodies branches and related entities",
          "events deadlines and calls for feedback",
        ]
      : []
  );
  if (trigger === "initial") {
    const existing = await repository.getInitialCompanyProfileScan(companyId);
    if (existing) return { scan: existing, idempotent: true };
  }
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const startedAt = now().toISOString();
  const scanId = id();
  const scan: CiCompanyProfileScan = {
    id: scanId,
    companyId,
    trigger,
    status: "collecting",
    companyUpdatedAt: company.updatedAt,
    taskId: null,
    feedbackToken: null,
    providerId: null,
    modelId: null,
    policyVersion: null,
    instructionVersion: CI_PROFILE_SCAN_INSTRUCTION_VERSION,
    schemaVersion: CI_PROFILE_SCAN_SCHEMA_VERSION,
    scanVersion: CI_PROFILE_SCAN_VERSION,
    safeErrorCode: null,
    unresolvedReason: null,
    reviewOutcome: null,
    startedAt,
    completedAt: null,
    evidence: [],
    suggestions: [],
    researchTopics,
    knowledgeCandidates: [],
  };
  try {
    await repository.createCompanyProfileScanRun(scan);
  } catch (error) {
    if (
      trigger === "initial" &&
      error instanceof CiValidationError &&
      error.code === "COMPANY_PROFILE_SCAN_CONFLICT"
    ) {
      const existing = await repository.getInitialCompanyProfileScan(companyId);
      if (existing) return { scan: existing, idempotent: true };
    }
    throw error;
  }
  await dependencies.onProgress?.({
    stage: "homepage_validation",
    completedUnits: 0,
    totalUnits: 6,
    message: "Validating the configured homepage.",
    scanId,
  });

  let collection: ProfileScanCollectionResult;
  let usedSearchDiscovery = false;
  try {
    await dependencies.onProgress?.({
      stage: "source_discovery",
      completedUnits: 1,
      totalUnits: 6,
      message: "Discovering and qualifying bounded source candidates.",
      scanId,
    });
    const blockedPageFallback = dependencies.blockedPageFallback !== undefined
      ? dependencies.blockedPageFallback
      : dependencies.fetcher
        ? null
        : await import("./blocked-page-fallback-server")
          .then((module) => module.createBlockedPageFallback({ ownCompany: company.isSelf }))
          .catch(() => null);
    const productOverrides = (await repository.listProductOverrides?.(company.id).catch(() => [])) ?? [];
    const excludedKeys = new Set(productOverrides.filter((item) => item.state === "excluded").map((item) => item.urlKey));
    const manualProductUrls = productOverrides.filter((item) => item.state === "added").map((item) => item.url);
    collection = await collectCompanyProfileDocuments(company.websiteUrl, {
      fetcher: dependencies.fetcher,
      blockedPageFallback,
      excludedProductKeys: excludedKeys,
      productUrls: [
        ...company.productUrls,
        ...manualProductUrls,
        ...(company.category === "industry_governance"
          ? company.updateSources.map((source) => source.url)
          : []),
        ...(dependencies.seedUrls ?? []),
      ],
      socialUrls: company.socialUrls,
    });
  } catch (error) {
    const acquisitionFailed = error instanceof SourceAcquisitionError;
    const code = acquisitionFailed
      ? error.code
      : "PROFILE_COLLECTION_FAILED";
    if (acquisitionFailed) {
      try {
        await dependencies.onProgress?.({
          stage: "search_grounded_discovery",
          completedUnits: 2,
          totalUnits: 6,
          message:
            "Direct homepage collection failed. Running bounded, citation-preserving web discovery.",
          scanId,
        });
        const searchDiscoverer: CompanySearchDiscoverer =
          dependencies.searchDiscoverer ??
          await import("./search-discovery-server").then(
            (module) => module.discoverCompanyProfileWithWebSearch,
          );
        const discovery = await searchDiscoverer({
          companyName: company.name,
          websiteUrl: company.websiteUrl,
          topics: researchTopics,
          allowedDomains: company.category === "industry_governance" ? allowedSearchDomains(company) : undefined,
          telemetryContext: {
            scanId,
            traceId: scanId,
            externalEventId: `${scanId}:search-grounded-discovery:1`,
          },
        });
        collection = await collectSearchGroundedCompanyProfileDocuments(
          company.websiteUrl,
          code,
          discovery,
          { fetcher: dependencies.fetcher, scanId },
        );
        usedSearchDiscovery = true;
      } catch (searchError) {
        const searchCode =
          searchError instanceof SearchDiscoveryError
            ? searchError.code
            : "SEARCH_DISCOVERY_FAILED";
        await repository.addCompanyProfileScanEvidence({
          scanId,
          evidenceId: null,
          canonicalUrl: company.websiteUrl,
          collectionStatus: "failed",
          errorCode: code,
        });
        await repository.addCompanyProfileScanEvidence({
          scanId,
          evidenceId: null,
          canonicalUrl: `search-grounded:${scanId}`,
          collectionStatus: "failed",
          errorCode: searchCode,
        });
        await repository.updateCompanyProfileScanRun(scanId, {
          status: "failed",
          safeErrorCode: searchCode,
          unresolvedReason: homepageFailureReason(code, searchCode),
          completedAt: now().toISOString(),
        });
        return { scanId, status: "failed" as const, idempotent: false };
      }
    } else {
      await repository.addCompanyProfileScanEvidence({
        scanId,
        evidenceId: null,
        canonicalUrl: company.websiteUrl,
        collectionStatus: "failed",
        errorCode: code,
      });
      await repository.updateCompanyProfileScanRun(scanId, {
        status: "failed",
        safeErrorCode: code,
        unresolvedReason: "The configured homepage could not be collected.",
        completedAt: now().toISOString(),
      });
      return { scanId, status: "failed" as const, idempotent: false };
    }
  }
  if (researchTopics.length && !usedSearchDiscovery) {
    await dependencies.onProgress?.({
      stage: "topic_discovery",
      completedUnits: 2,
      totalUnits: 6,
      message: `Searching trusted sources for ${researchTopics.join(", ")}.`,
      scanId,
    });
    try {
      const searchDiscoverer: CompanySearchDiscoverer =
        dependencies.searchDiscoverer ??
        await import("./search-discovery-server").then(
          (module) => module.discoverCompanyProfileWithWebSearch,
        );
      const discovery = await searchDiscoverer({
        companyName: company.name,
        websiteUrl: company.websiteUrl,
        topics: researchTopics,
        allowedDomains: company.category === "industry_governance" ? allowedSearchDomains(company) : undefined,
        telemetryContext: {
          scanId,
          traceId: scanId,
          externalEventId: `${scanId}:topic-discovery:1`,
        },
      });
      const topicCollection = await collectSearchGroundedCompanyProfileDocuments(
        company.websiteUrl,
        "TOPIC_DISCOVERY_REQUESTED",
        discovery,
        { fetcher: dependencies.fetcher, scanId },
      );
      const topicReport = topicCollection.documents.find(
        (document) => document.searchGrounding,
      );
      const topicDocuments = [
        ...topicCollection.documents
          .filter((document) => !document.searchGrounding)
          .slice(0, 2),
        ...(topicReport ? [topicReport] : []),
      ];
      collection = {
        documents: [
          ...collection.documents.slice(0, 3),
          ...topicDocuments,
        ].slice(0, CI_PROFILE_SCAN_LIMITS.maxDocuments),
        failures: [
          ...collection.failures,
          ...topicCollection.failures.filter(
            (failure) => failure.errorCode !== "TOPIC_DISCOVERY_REQUESTED",
          ),
        ],
        detectedSocialUrls: [...new Set([
          ...collection.detectedSocialUrls,
          ...topicCollection.detectedSocialUrls,
        ])].sort(),
        manifest: [...collection.manifest, ...topicCollection.manifest],
      };
    } catch (error) {
      collection.failures.push({
        canonicalUrl: `topic-discovery:${scanId}`,
        errorCode: error instanceof SearchDiscoveryError
          ? error.code
          : "TOPIC_DISCOVERY_FAILED",
      });
    }
  }
  await repository.upsertScanManifest?.(collection.manifest.map((entry) => ({
    ...entry,
    id: id(),
    scanId,
    evidenceId: null,
    createdAt: now().toISOString(),
  })));

  const evidenceDocuments: ProfileScanEvidenceDocument[] = [];
  let persistenceCanonicalUrl: string | null = null;
  try {
    await dependencies.onProgress?.({
      stage: "evidence_seed",
      completedUnits: 3,
      totalUnits: 6,
      message: `Persisting ${collection.documents.length} qualified page${collection.documents.length === 1 ? "" : "s"} as immutable evidence.`,
      scanId,
    });
    for (const document of collection.documents) {
      persistenceCanonicalUrl = document.canonicalUrl;
      const persisted = await persistProfileEvidence(
        repository,
        company,
        scanId,
        document,
        now().toISOString(),
        id,
      );
      await repository.addCompanyProfileScanEvidence({
        scanId,
        evidenceId: persisted.evidenceId,
        canonicalUrl: document.canonicalUrl,
        collectionStatus: persisted.status,
        errorCode: null,
      });
      for (const alias of document.aliases) {
        await repository.linkEvidenceAlias?.({
          evidenceId: persisted.evidenceId,
          requestedUrl: alias,
          finalUrl: document.canonicalUrl,
          scanId,
          createdAt: now().toISOString(),
        });
      }
      const linkedManifest = collection.manifest
        .filter((entry) =>
          document.searchGrounding
            ? entry.collectionStatus === "indexed_only"
            : entry.finalUrl === document.canonicalUrl
        )
        .map((entry): CiScanManifestEntry => ({
          ...entry,
          id: id(),
          scanId,
          evidenceId: persisted.evidenceId,
          createdAt: now().toISOString(),
        }));
      await repository.upsertScanManifest?.(linkedManifest);
      evidenceDocuments.push({
        id: persisted.evidenceId,
        canonicalUrl:
          document.searchGrounding?.citations[0]?.url ??
          document.canonicalUrl,
        sourceUrls: document.searchGrounding?.citations.map(
          (citation) => citation.url,
        ),
        evidenceTier: document.searchGrounding ? "secondary" : "primary",
        title: document.searchGrounding
          ? `Search-grounded company discovery: ${company.name}`
          : document.acquired.title,
        normalizedContent: document.acquired.normalizedContent,
      });
    }
    for (const failure of collection.failures) {
      await repository.addCompanyProfileScanEvidence({
        scanId,
        evidenceId: null,
        canonicalUrl: failure.canonicalUrl,
        collectionStatus: "failed",
        errorCode: failure.errorCode,
      });
    }
  } catch (error) {
    const databaseCategory =
      error instanceof Error && /unique/i.test(error.message)
        ? "DATABASE_UNIQUE_CONSTRAINT"
        : error instanceof Error && /foreign key/i.test(error.message)
          ? "DATABASE_FOREIGN_KEY_CONSTRAINT"
          : error instanceof Error && /not null/i.test(error.message)
            ? "DATABASE_NOT_NULL_CONSTRAINT"
            : "DATABASE_WRITE_FAILED";
    if (persistenceCanonicalUrl) {
      const existing = collection.manifest.find(
        (entry) => entry.finalUrl === persistenceCanonicalUrl,
      );
      if (existing) {
        await repository.upsertScanManifest?.([{
          ...existing,
          id: id(),
          scanId,
          evidenceId: null,
          collectionStatus: "persistence_failed",
          safeErrorCode: databaseCategory,
          createdAt: now().toISOString(),
        }]);
      }
    }
    await repository.updateCompanyProfileScanRun(scanId, {
      status: "failed",
      safeErrorCode: "PROFILE_EVIDENCE_PERSISTENCE_FAILED",
      unresolvedReason:
        `Collected profile material remains safe, but association persistence failed` +
        `${persistenceCanonicalUrl ? ` for ${persistenceCanonicalUrl}` : ""} (${databaseCategory}).`,
      completedAt: now().toISOString(),
    });
    return { scanId, status: "failed" as const, idempotent: false };
  }
  // Offices and legal entities on the company's own pages are stored with the scan, so a refreshed scan refreshes them.
  await repository.recordCompanyPresence?.(
    { id: company.id, name: company.name, legalEntities: company.legalEntities },
    evidenceDocuments.filter((document) => document.evidenceTier !== "secondary").map((document) => ({ url: document.canonicalUrl, text: document.normalizedContent })),
    now().toISOString(),
  );
  const analysis = await analyzeCompanyProfileEvidence({
    company,
    scanId,
    evidenceDocuments,
    detectedSocialUrls: collection.detectedSocialUrls,
    researchTopics,
    repository,
    router: dependencies.router,
    now,
    id,
    onProgress: dependencies.onProgress,
  });
  return {
    ...analysis,
    partialFailureCount: collection.failures.length,
    idempotent: false,
  };
}
