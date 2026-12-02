import {
  CI_FETCH_USER_AGENT,
  SourceAcquisitionError,
  acquirePublicDocument,
  readBoundedBytes,
  type AcquiredDocument,
  type FetchLike,
} from "./collection";
import { parseFeed } from "./feed-adapter";
import {
  DISCOVERY_LIMITS,
  assessSourceIdentity,
  classifyCandidate,
  createHostThrottle,
  decideApply,
  detectFeedLinks,
  extractLinks,
  formatDiscoveryNote,
  hostOf,
  registrableDomain,
  robotsCrawlDelayMs,
  sitemapsFromRobots,
  sourceRole,
  trustTier,
  type IdentityAssessment,
  type SourceApplyDecision,
  type SourceRole,
  type SourceTrustTier,
} from "./source-discovery";
import type { CiCompany, CiSourceClass } from "./types";
import { normalizePublicUrl } from "./validation";

export interface SourceProposal {
  url: string;
  label: string;
  sourceClass: CiSourceClass;
  role: SourceRole;
  tier: SourceTrustTier;
  identity: IdentityAssessment | null;
  decision: SourceApplyDecision;
  feedUrls: string[];
  applied: boolean;
  note: string;
  errorCode: string | null;
}

export interface SourceDiscoveryResult {
  companyId: string;
  requestsUsed: number;
  proposals: SourceProposal[];
  /** Brands seen on official-domain pages that differ from the company name. */
  aliasCandidates: string[];
}

export interface SourceDiscoveryDeps {
  company: Pick<CiCompany, "id" | "name" | "websiteUrl" | "legalEntities"> & Partial<Pick<CiCompany, "aliases" | "ownedDomains" | "nameShared">>;
  aliases?: string[];
  existingCanonicalUrls: Set<string>;
  vocabulary?: readonly string[];
  fetcher?: FetchLike;
  acquire?: (url: string) => Promise<AcquiredDocument>;
  throttle?: ReturnType<typeof createHostThrottle>;
  /**
   * Fallback page finder for sites that block our crawler: returns URLs on the company's
   * own domain that a web search knows about. Only used when the home page and sitemap
   * both yielded nothing.
   */
  searchPages?: (input: { domain: string; companyName: string }) => Promise<string[]>;
  /** Pause before retrying a rate-limited home page. */
  retryDelayMs?: number;
  /** Persists an auto-enabled source; only called for Tier A confirmed sources. */
  addSource: (input: { url: string; label: string; sourceClass: CiSourceClass; note: string }) => Promise<void>;
}

const CLASS_PRIORITY: CiSourceClass[] = ["release_notes", "support_site", "product_documentation", "newsroom", "blog", "event_website", "public_newsletter"];

/** Section root: a dedicated subdomain is its own source; otherwise the first path segment. */
function sectionRoot(url: string, websiteHost: string | null) {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  if (websiteHost && host !== websiteHost) return `${parsed.origin}/`;
  const first = parsed.pathname.split("/").filter(Boolean)[0];
  return first ? `${parsed.origin}/${first}/` : `${parsed.origin}/`;
}

export async function runSourceDiscovery(deps: SourceDiscoveryDeps): Promise<SourceDiscoveryResult> {
  const { company } = deps;
  const result: SourceDiscoveryResult = { companyId: company.id, requestsUsed: 0, proposals: [], aliasCandidates: [] };
  if (!company.websiteUrl) return result;
  const website = normalizePublicUrl(company.websiteUrl);
  const websiteHost = hostOf(website);
  const throttle = deps.throttle ?? createHostThrottle();
  const fetcher = deps.fetcher ?? fetch;
  const aliases = [...(deps.aliases ?? []), ...company.legalEntities, ...(company.aliases ?? [])];

  const spend = async (url: string) => {
    if (result.requestsUsed >= DISCOVERY_LIMITS.maxRequestsPerRun) {
      throw new SourceAcquisitionError("The discovery request budget is used up.", "DISCOVERY_BUDGET_EXHAUSTED");
    }
    result.requestsUsed += 1;
    await throttle.wait(new URL(url).hostname);
  };
  const acquire = async (url: string) => {
    await spend(url);
    return (deps.acquire ?? ((target: string) => acquirePublicDocument(target, { fetcher })))(url);
  };
  const fetchText = async (url: string) => {
    await spend(url);
    try {
      const response = await fetcher(url, { headers: { "user-agent": CI_FETCH_USER_AGENT, accept: "text/plain, application/xml, text/xml" }, redirect: "follow" });
      if (!response.ok) return null;
      return new TextDecoder().decode(await readBoundedBytes(response, 500_000));
    } catch {
      return null;
    }
  };

  // The home page is the best link source but not the only one: sites that rate-limit
  // or block us (HTTP 429/503) get one short retry, then discovery continues from the
  // sitemap instead of failing the whole run.
  let homeError: unknown = null;
  let homeLinks: string[] = [];
  const isTransient = (error: unknown) =>
    error instanceof SourceAcquisitionError && (error.httpStatus === 429 || error.httpStatus === 503);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const home = await acquire(website);
      homeLinks = extractLinks(home.originalContent, home.finalUrl);
      homeError = null;
      break;
    } catch (error) {
      homeError = error;
      if (!isTransient(error) || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, deps.retryDelayMs ?? 2_000));
    }
  }
  if (homeError && !isTransient(homeError)) throw homeError;

  const robots = await fetchText(new URL("/robots.txt", website).toString());
  const sitemapUrls = robots ? sitemapsFromRobots(robots, website) : [];
  if (robots && websiteHost) {
    const delay = robotsCrawlDelayMs(robots, CI_FETCH_USER_AGENT);
    if (delay) throttle.setInterval(new URL(website).hostname, delay);
  }
  const sitemapEntries: string[] = [];
  for (const sitemapUrl of (sitemapUrls.length ? sitemapUrls : [new URL("/sitemap.xml", website).toString()]).slice(0, 2)) {
    const xml = await fetchText(sitemapUrl);
    const parsed = xml ? parseFeed(xml, sitemapUrl) : null;
    if (!parsed) continue;
    if (parsed.kind === "sitemap_index") {
      for (const child of parsed.entries.slice(0, 2)) {
        const childXml = await fetchText(child.url);
        const childParsed = childXml ? parseFeed(childXml, child.url) : null;
        if (childParsed?.kind === "sitemap") sitemapEntries.push(...childParsed.entries.map((entry) => entry.url));
      }
    } else if (parsed.kind === "sitemap") {
      sitemapEntries.push(...parsed.entries.map((entry) => entry.url));
    }
  }

  let searchedFallback = false;
  if (homeError && sitemapEntries.length === 0 && deps.searchPages && websiteHost) {
    try {
      const found = await deps.searchPages({ domain: websiteHost, companyName: company.name });
      // Search hits are accepted only on the company's own registrable domain.
      for (const url of found) {
        const host = hostOf(url);
        if (host && registrableDomain(host) === registrableDomain(websiteHost)) sitemapEntries.push(url);
      }
      searchedFallback = sitemapEntries.length > 0;
    } catch {
      // Search is best-effort; fall through to the rate-limit error below.
    }
  }
  if (homeError && sitemapEntries.length === 0) {
    throw new SourceAcquisitionError(
      "The company website is rate-limiting automated requests (HTTP 429), so sources could not be discovered. Try again in a few minutes, or add sources manually.",
      "SOURCE_RATE_LIMITED",
      429,
    );
  }

  // One candidate per section root, best class first.
  const roots = new Map<string, { url: string; sourceClass: CiSourceClass; accessMode: ReturnType<typeof classifyCandidate>["accessMode"]; linked: boolean }>();
  for (const [urls, linked] of [[homeLinks, true], [sitemapEntries, false]] as const) {
    for (const raw of urls) {
      let canonical: string;
      try {
        canonical = normalizePublicUrl(raw);
      } catch {
        continue;
      }
      const classified = classifyCandidate(canonical);
      if (classified.sourceClass === "corporate_website") continue;
      const isSocial = classified.sourceClass === "linkedin" || classified.sourceClass === "youtube";
      const root = isSocial ? canonical : sectionRoot(canonical, websiteHost);
      const previous = roots.get(root);
      if (!previous) roots.set(root, { url: isSocial ? canonical : root, ...classified, linked });
      else if (linked) previous.linked = true;
    }
  }
  const ordered = [...roots.values()]
    .filter((candidate) => !deps.existingCanonicalUrls.has(candidate.url))
    .sort((a, b) => {
      const rank = (value: CiSourceClass) => { const index = CLASS_PRIORITY.indexOf(value); return index < 0 ? 99 : index; };
      return rank(a.sourceClass) - rank(b.sourceClass) || a.url.localeCompare(b.url);
    })
    .slice(0, DISCOVERY_LIMITS.maxCandidates);

  let autoEnabled = 0;
  for (const candidate of ordered) {
    const tier = trustTier({ candidateUrl: candidate.url, websiteUrl: website, linkedFromOfficial: candidate.linked, reciprocal: false, ownedHosts: company.ownedDomains });
    const base = {
      url: candidate.url,
      label: new URL(candidate.url).hostname + (new URL(candidate.url).pathname === "/" ? "" : new URL(candidate.url).pathname.replace(/\/$/, "")),
      sourceClass: candidate.sourceClass,
      role: sourceRole(candidate.sourceClass),
      tier,
      feedUrls: [] as string[],
      applied: false,
    };
    // Social channels are recorded, never fetched: LinkedIn forbids automated access and
    // its public snippets are collected through search elsewhere.
    if (candidate.sourceClass === "linkedin" || candidate.sourceClass === "youtube") {
      result.proposals.push({ ...base, identity: null, decision: "review", note: "Official channel link; not fetched directly.", errorCode: null });
      continue;
    }
    let document: AcquiredDocument;
    try {
      document = await acquire(candidate.url);
    } catch (error) {
      const errorCode = error instanceof SourceAcquisitionError ? error.code : "SOURCE_FETCH_FAILED";
      if (errorCode === "DISCOVERY_BUDGET_EXHAUSTED") break;
      const robotsAllowed = errorCode !== "ROBOTS_BLOCKED";
      result.proposals.push({
        ...base,
        identity: null,
        decision: robotsAllowed ? "review" : "ignore",
        note: robotsAllowed ? "Could not be read; needs manual access." : "Disallowed by the site's robots policy.",
        errorCode,
      });
      continue;
    }
    const pageLinks = extractLinks(document.originalContent, document.finalUrl);
    const reciprocal = !!websiteHost && pageLinks.some((link) => registrableDomain(hostOf(link) ?? "") === registrableDomain(websiteHost));
    const finalTier = trustTier({ candidateUrl: document.finalUrl, websiteUrl: website, linkedFromOfficial: candidate.linked, reciprocal });
    const identity = assessSourceIdentity({
      companyName: company.name,
      aliases,
      tier: finalTier,
      linkedFromOfficial: candidate.linked,
      reciprocal,
      title: document.title,
      text: document.normalizedContent,
      vocabulary: deps.vocabulary,
      nameShared: company.nameShared,
    });
    if (identity.aliasCandidate && !result.aliasCandidates.includes(identity.aliasCandidate)) {
      result.aliasCandidates.push(identity.aliasCandidate);
    }
    const decision = decideApply({
      tier: finalTier,
      verdict: identity.verdict,
      score: identity.score,
      sourceClass: candidate.sourceClass,
      accessMode: candidate.accessMode,
      robotsAllowed: true,
      autoEnabledSoFar: autoEnabled,
    });
    const note = formatDiscoveryNote({ verdict: identity.verdict, score: identity.score, reasons: identity.reasons, auto: decision === "auto_enable" });
    let applied = false;
    if (decision === "auto_enable") {
      await deps.addSource({ url: candidate.url, label: document.title.slice(0, 120) || base.label, sourceClass: candidate.sourceClass, note });
      autoEnabled += 1;
      applied = true;
    }
    result.proposals.push({
      ...base,
      tier: finalTier,
      feedUrls: detectFeedLinks(document.originalContent, document.finalUrl),
      identity,
      decision,
      applied,
      note,
      errorCode: null,
    });
  }
  if (searchedFallback) {
    result.proposals = result.proposals.map((proposal) => ({
      ...proposal,
      note: `${proposal.note} Found through web search because the site blocks automated access.`.trim(),
    }));
  }
  return result;
}
