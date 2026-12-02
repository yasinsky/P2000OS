import { FIRECRAWL_INTEGRATION_TAG } from "./firecrawl-integration";
import { extractText, getDocumentProxy } from "unpdf";
import {
  descriptiveTitle,
  extractHtmlDocument,
  normalizeEvidenceText,
  sha256,
} from "./content";
import type { UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { parseFeed } from "./feed-adapter";
import { createHostThrottle, robotsCrawlDelayMs } from "./host-throttle";
import { CiValidationError } from "./types";
import { normalizePublicUrl } from "./validation";
import { providerKey } from "../credentials/runtime";

export const CI_FETCH_LIMITS = {
  maxRedirects: 3,
  rendererMaxAttempts: 2,
  timeoutMs: 12_000,
  rendererTimeoutMs: 20_000,
  maxResponseBytes: 1_000_000,
  maxRobotsBytes: 64_000,
} as const;

export const CI_FETCH_USER_AGENT =
  "PMMOSCompetitiveIntelligence/1.0 (+https://pmm-os.local/competitive-intelligence)";

// Real network fetches share one throttle so no site sees bursts from this app.
// Injected fetchers (tests, fixtures) skip it.
const hostThrottle = createHostThrottle();

async function politeWait(fetcher: FetchLike, url: URL) {
  if (fetcher === (fetch as FetchLike)) await hostThrottle.wait(url.hostname);
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface AcquiredDocument {
  status: "captured" | "unchanged";
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number;
  contentType: string | null;
  etag: string | null;
  lastModified: string | null;
  title: string;
  language: string | null;
  originalContent: string;
  normalizedContent: string;
  originalHash: string;
  normalizedHash: string;
  transport: "direct" | "firecrawl" | "search" | "browserless";
  providerCredits: number | null;
  /** Set when the text came from a fallback route rather than the page itself. */
  captureRoute?: "feed" | "search_snippets";
}

export interface RenderedPageResponse {
  response: Response;
  finalUrl: string;
  providerCredits: number | null;
}

export interface RenderedPageRequest {
  etag?: string | null;
  lastModified?: string | null;
}

export type PublicPageRenderer = (
  targetUrl: string,
  request?: RenderedPageRequest,
) => Promise<RenderedPageResponse>;

export interface FirecrawlScrapeDocument {
  markdown?: string;
  html?: string;
  rawHtml?: string;
  metadata?: {
    url?: string;
    sourceURL?: string;
    statusCode?: number;
    contentType?: string;
    scrapeId?: string;
    creditsUsed?: number;
    proxyUsed?: string;
  };
}

export interface FirecrawlScrapeClient {
  scrape(
    url: string,
    options: {
      formats: Array<"rawHtml" | "markdown">;
      onlyMainContent: boolean;
      maxAge: number;
      timeout: number;
      proxy: string;
      integration: string;
    },
  ): Promise<FirecrawlScrapeDocument>;
}

/**
 * Retrieves robots.txt through the selected capture tool when the site answers the plain
 * request with 401/403 (some sites bot-protect robots.txt itself). Returns the policy text,
 * or null when it still cannot be read. The rules found are obeyed exactly like a directly
 * fetched file: a Disallow stays terminal and an unreadable policy still blocks the call.
 */
export type RobotsFallback = (robotsUrl: string) => Promise<string | null>;

/** Provider output for a text file may arrive wrapped in HTML; reduce it to plain robots text or null. */
export function robotsTextFromProviderBody(body: string): string | null {
  let text = body.trim();
  if (/<[a-z!][^>]*>/i.test(text)) {
    text = text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
      .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'");
  }
  return /^\s*(user-agent|sitemap|disallow|allow|crawl-delay)\s*:/im.test(text) ? text.slice(0, CI_FETCH_LIMITS.maxRobotsBytes) : null;
}

export class SourceAcquisitionError extends CiValidationError {
  constructor(
    message: string,
    code: string,
    readonly httpStatus: number | null = null,
  ) {
    super(message, code, code === "AUTHENTICATION_REQUIRED" ? 422 : 400);
    this.name = "SourceAcquisitionError";
  }
}

function timeoutSignal(timeoutMs: number) {
  return AbortSignal.timeout(timeoutMs);
}

export function createFirecrawlRenderer(options: {
  client: FirecrawlScrapeClient;
  telemetry?: UsageEventTelemetry;
  now?: () => Date;
  id?: () => string;
  proxy?: string;
}): PublicPageRenderer {
  const proxy = options.proxy ?? "auto";
  return async (targetUrl, request = {}) => {
    for (
      let attemptIndex = 0;
      attemptIndex < CI_FETCH_LIMITS.rendererMaxAttempts;
      attemptIndex += 1
    ) {
      const startedAt = Date.now();
      const eventId = (options.id ?? (() => crypto.randomUUID()))();
      let document: FirecrawlScrapeDocument;
      try {
        document = await options.client.scrape(targetUrl, {
          formats: ["rawHtml", "markdown"],
          onlyMainContent: false,
          maxAge: 0,
          timeout: 15_000,
          proxy,
          integration: FIRECRAWL_INTEGRATION_TAG,
        });
      } catch (error) {
        const providerStatus = error && typeof error === "object" && "status" in error
          ? Number(error.status)
          : null;
        const timedOut =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError" || error.name === "JobTimeoutError");
        const retryable = providerStatus != null && providerStatus >= 500;
        const code = timedOut
          ? "RENDERER_TIMEOUT"
          : providerStatus === 401 || providerStatus === 403
            ? "RENDERER_AUTHENTICATION_FAILED"
            : providerStatus === 429
              ? "RENDERER_RATE_LIMITED"
              : retryable
                ? "RENDERER_UNAVAILABLE"
                : "RENDERER_REQUEST_REJECTED";
        await options.telemetry?.reportUsageEvent({
          external_event_id: `firecrawl:${eventId}`,
          timestamp: (options.now ?? (() => new Date()))().toISOString(),
          project: "pmm-os",
          module: "competitor-intelligence",
          workflow: "public-source-collection",
          task: "rendered-page-collection",
          provider: "firecrawl",
          model: "firecrawl-scrape",
          environment:
            process.env.NODE_ENV === "production" ? "production" : "development",
          usage: {
            input_tokens: 0,
            cached_input_tokens: 0,
            output_tokens: 0,
            reasoning_tokens: 0,
            image_units: 0,
            audio_units: 0,
            tool_calls: 0,
            page_count: 0,
            search_count: 0,
            credit_count: 0,
            browser_minutes: 0,
          },
          latency_ms: Date.now() - startedAt,
          retry_count: attemptIndex,
          status: "failed",
          trace_id: eventId,
          metadata: {
            operation: "page_collection",
            proxy,
            provider_error_code: code,
            provider_status: providerStatus,
            provider_error_message: error instanceof Error ? error.message.slice(0, 200) : null,
            conditional_request_requested: Boolean(request.etag || request.lastModified),
          },
          raw_usage: {},
        });
        if (retryable && attemptIndex + 1 < CI_FETCH_LIMITS.rendererMaxAttempts) {
          continue;
        }
        throw new SourceAcquisitionError(
          timedOut
            ? "The Firecrawl page request timed out."
            : "The Firecrawl page transport could not complete the request.",
          code,
          providerStatus,
        );
      }

      const metadata = document.metadata ?? {};
      const status = Number.isFinite(metadata.statusCode) ? metadata.statusCode! : 200;
      // Heavy pages (LinkedIn, SPA shells) blow past the evidence limit as raw
      // HTML; their rendered markdown is the readable evidence and fits.
      const html = document.rawHtml ?? document.html ?? "";
      const useMarkdown =
        !html ||
        (Boolean(document.markdown) &&
          new TextEncoder().encode(html).byteLength > CI_FETCH_LIMITS.maxResponseBytes);
      const content = useMarkdown ? document.markdown ?? html : html;
      const contentType = useMarkdown
        ? "text/plain; charset=utf-8"
        : metadata.contentType ?? "text/html; charset=utf-8";
      const response = new Response(content, {
        status,
        headers: { "content-type": contentType },
      });
      const providerCredits = Number.isFinite(metadata.creditsUsed)
        ? metadata.creditsUsed!
        : response.ok ? 1 : 0;
      await options.telemetry?.reportUsageEvent({
        external_event_id: `firecrawl:${eventId}`,
        timestamp: (options.now ?? (() => new Date()))().toISOString(),
        project: "pmm-os",
        module: "competitor-intelligence",
        workflow: "public-source-collection",
        task: "rendered-page-collection",
        provider: "firecrawl",
        model: "firecrawl-scrape",
        environment:
          process.env.NODE_ENV === "production" ? "production" : "development",
        usage: {
          input_tokens: 0,
          cached_input_tokens: 0,
          output_tokens: 0,
          reasoning_tokens: 0,
          image_units: 0,
          audio_units: 0,
          tool_calls: 0,
          page_count: response.ok ? 1 : 0,
          search_count: 0,
          credit_count: providerCredits ?? 0,
          browser_minutes: 0,
        },
        latency_ms: Date.now() - startedAt,
        retry_count: attemptIndex,
        status: response.ok ? "success" : "failed",
        request_id: metadata.scrapeId,
        trace_id: eventId,
        metadata: {
          operation: "page_collection",
          proxy,
          proxy_used: metadata.proxyUsed ?? null,
          provider_credits: providerCredits,
          target_status: status,
          conditional_request_requested: Boolean(request.etag || request.lastModified),
        },
        raw_usage: {
          provider_credits: providerCredits,
        },
      });
      return {
        response,
        finalUrl: metadata.url ?? metadata.sourceURL ?? targetUrl,
        providerCredits,
      };
    }

    throw new SourceAcquisitionError(
      "The Firecrawl page transport exhausted its retry limit.",
      "RENDERER_UNAVAILABLE",
    );
  };
}

async function configuredRenderer(fetcherWasInjected: boolean) {
  if (fetcherWasInjected) return undefined;
  if (!providerKey("firecrawl")) return undefined;
  return import("./collection-server").then(
    (module) => module.getServerFirecrawlRenderer(),
  );
}

// A fetch-injected call (tests) never reaches a provider. Otherwise the selected capture
// tool (Firecrawl or Browserless) is used, and only when one is configured server-side.
async function configuredRobotsFallback(fetcherWasInjected: boolean): Promise<RobotsFallback | undefined> {
  if (fetcherWasInjected) return undefined;
  if (!providerKey("firecrawl") && !providerKey("browserless")) return undefined;
  return import("./doc-discovery/server").then((module) => module.getServerRobotsFallback()).catch(() => undefined);
}

const CAMPAIGN_PARAMETER_PATTERN = /^utm_(source|medium|campaign|content|term)$/i;
const OPAQUE_CLICK_PARAMETERS = new Set(["_hsenc", "_hsmi", "hsctatracking"]);

function normalizePublicFetchUrl(input: string, preserveCampaignParameters = false) {
  const resolved = new URL(input);
  const preservesDirectorySlash =
    resolved.pathname.length > 1 && resolved.pathname.endsWith("/");
  const normalized = new URL(normalizePublicUrl(resolved.toString()));
  if (preservesDirectorySlash && !normalized.pathname.endsWith("/")) {
    normalized.pathname = `${normalized.pathname}/`;
  }
  if (preserveCampaignParameters) {
    for (const key of [...normalized.searchParams.keys()]) {
      if (OPAQUE_CLICK_PARAMETERS.has(key.toLowerCase())) normalized.searchParams.delete(key);
    }
    for (const [key, value] of resolved.searchParams) {
      if (CAMPAIGN_PARAMETER_PATTERN.test(key) && value.trim()) {
        normalized.searchParams.set(key.toLowerCase(), value);
      }
    }
    normalized.searchParams.sort();
  }
  return normalized.toString();
}

async function readResponsePrefix(response: Response, maxBytes: number) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    const remaining = maxBytes - size;
    chunks.push(value.byteLength > remaining ? value.slice(0, remaining) : value);
    size += Math.min(value.byteLength, remaining);
    if (value.byteLength > remaining || size === maxBytes) {
      await reader.cancel("redirect markup prefix read");
      break;
    }
  }
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function attributeValue(tag: string, name: string) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}

function refreshTarget(value: string | null) {
  if (!value) return null;
  const match = value.match(/^\s*\d+(?:\.\d+)?\s*;\s*url\s*=\s*(.+?)\s*$/i);
  return match?.[1]?.replace(/^["']|["']$/g, "") || null;
}

async function discoverClientRedirect(response: Response) {
  const headerTarget = refreshTarget(response.headers.get("refresh"));
  if (headerTarget) return headerTarget;
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) return null;
  const markup = await readResponsePrefix(response.clone(), 128 * 1024);
  for (const match of markup.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    if (attributeValue(tag, "http-equiv")?.toLowerCase() !== "refresh") continue;
    const target = refreshTarget(attributeValue(tag, "content"));
    if (target) return target.replaceAll("&amp;", "&");
  }
  // HubSpot's e3t endpoint responds 200 with a fingerprinting script, plus a
  // no-JavaScript fallback link to its encoded tracking endpoint. Following
  // that explicit fallback produces the ordinary HTTP redirect to the real
  // destination without executing untrusted script.
  if (/you(?:'|&apos;)re being redirected/i.test(markup)) {
    for (const match of markup.matchAll(/<a\b[^>]*>/gi)) {
      const href = attributeValue(match[0], "href")?.replaceAll("&amp;", "&");
      if (href && /\/events\/public\/v1\/encoded\/track\//i.test(href)) return href;
    }
  }
  const scriptTarget = markup.match(/(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i)?.[1]
    ?? markup.match(/(?:window\.)?location\.(?:assign|replace)\(\s*["']([^"']+)["']\s*\)/i)?.[1];
  return scriptTarget?.replaceAll("&amp;", "&") ?? null;
}

// Exported (alongside readBoundedText, its string-decoding wrapper) so D2
// Sequence 3's content capture can read a response's bytes without corrupting
// binary formats like PDF the way decoding straight to a string would.
export async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new SourceAcquisitionError(
      "The source is larger than the configured evidence limit.",
      "SOURCE_TOO_LARGE",
      response.status,
    );
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel("response limit exceeded");
      throw new SourceAcquisitionError(
        "The source is larger than the configured evidence limit.",
        "SOURCE_TOO_LARGE",
        response.status,
      );
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function readBoundedText(response: Response, maxBytes: number) {
  return new TextDecoder().decode(await readBoundedBytes(response, maxBytes));
}

interface RobotsGroup {
  agents: string[];
  rules: Array<{ allow: boolean; path: string }>;
}

export function robotsAllowsPath(
  robotsText: string,
  pathname: string,
  userAgent = CI_FETCH_USER_AGENT,
) {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let seenRule = false;
  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === "user-agent") {
      if (!current || seenRule) {
        current = { agents: [], rules: [] };
        groups.push(current);
        seenRule = false;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }
    if ((field === "allow" || field === "disallow") && current) {
      seenRule = true;
      if (value) current.rules.push({ allow: field === "allow", path: value });
    }
  }
  const agent = userAgent.toLowerCase().split(/[ /]/)[0];
  const exact = groups.filter((group) =>
    group.agents.some((candidate) => candidate !== "*" && agent.includes(candidate)),
  );
  const matching = exact.length
    ? exact
    : groups.filter((group) => group.agents.includes("*"));
  const rules = matching.flatMap((group) => group.rules);
  const applicable = rules
    .filter((rule) => pathname.startsWith(rule.path))
    .sort((a, b) => b.path.length - a.path.length);
  return applicable[0]?.allow ?? true;
}

/**
 * What a site's robots.txt said, kept for a few minutes. Reading many pages of one site (a help center, a product section)
 * would otherwise fetch robots.txt before every page, and each fetch waits out the per-host spacing. Only real network
 * fetches use it; an unreadable or blocked robots.txt is never kept, so a retry asks the site again.
 */
const ROBOTS_CACHE_MS = 10 * 60_000;
const ROBOTS_CACHE_MAX = 200;
const robotsCache = new Map<string, { text: string; at: number }>();
export function clearRobotsCache() { robotsCache.clear(); }
function rememberRobots(origin: string, text: string) {
  if (robotsCache.size >= ROBOTS_CACHE_MAX) robotsCache.delete(robotsCache.keys().next().value as string);
  robotsCache.set(origin, { text, at: Date.now() });
}

const AUTH_REDIRECT_PATTERN = /(?:^|\/)(?:sign[-_]?in|log[-_]?in|oauth|auth|sso)(?:\/|$)/i;

export async function assertRobotsAllowed(fetcher: FetchLike, target: URL, fallback?: RobotsFallback) {
  const cacheable = fetcher === (fetch as FetchLike);
  const cached = cacheable ? robotsCache.get(target.origin) : undefined;
  if (cached && Date.now() - cached.at < ROBOTS_CACHE_MS) {
    if (!robotsAllowsPath(cached.text, target.pathname)) {
      throw new SourceAcquisitionError("The source is disallowed by the site’s robots policy.", "ROBOTS_BLOCKED", 200);
    }
    return true;
  }
  let robotsUrl = new URL("/robots.txt", target.origin);
  for (
    let redirectCount = 0;
    redirectCount <= CI_FETCH_LIMITS.maxRedirects;
    redirectCount += 1
  ) {
    let response: Response;
    try {
      await politeWait(fetcher, robotsUrl);
      response = await fetcher(robotsUrl, {
        headers: { "user-agent": CI_FETCH_USER_AGENT, accept: "text/plain" },
        redirect: "manual",
        signal: timeoutSignal(Math.min(CI_FETCH_LIMITS.timeoutMs, 5_000)),
      });
    } catch {
      return false;
    }
    if (response.status === 401 || response.status === 403) {
      let provided: string | null = null;
      try {
        provided = fallback ? await fallback(robotsUrl.toString()) : null;
      } catch {
        provided = null;
      }
      if (provided !== null) {
        if (!robotsAllowsPath(provided, target.pathname)) {
          throw new SourceAcquisitionError(
            "The source is disallowed by the site’s robots policy.",
            "ROBOTS_BLOCKED",
            response.status,
          );
        }
        return true;
      }
      throw new SourceAcquisitionError(
        "The site blocks automated source access.",
        "ROBOTS_BLOCKED",
        response.status,
      );
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirectCount === CI_FETCH_LIMITS.maxRedirects) return false;
      // Hosts behind an access gate (private GitLab Pages, SSO) bounce every
      // unknown path, robots.txt included, to a sign-in page. That is a missing
      // robots file, not a policy.
      if (AUTH_REDIRECT_PATTERN.test(new URL(location, robotsUrl).pathname)) return true;
      robotsUrl = new URL(
        normalizePublicFetchUrl(new URL(location, robotsUrl).toString()),
      );
      continue;
    }
    if (!response.ok) {
      // RFC 9309: any other 4xx means no robots file, so crawling is allowed.
      const missing = response.status >= 400 && response.status < 500;
      if (missing && cacheable) rememberRobots(target.origin, "");
      return missing;
    }
    const text = await readBoundedText(response, CI_FETCH_LIMITS.maxRobotsBytes);
    const crawlDelay = robotsCrawlDelayMs(text, CI_FETCH_USER_AGENT);
    if (crawlDelay) hostThrottle.setInterval(target.hostname, crawlDelay);
    if (cacheable) rememberRobots(target.origin, text);
    if (!robotsAllowsPath(text, target.pathname)) {
      throw new SourceAcquisitionError(
        "The source is disallowed by the site’s robots policy.",
        "ROBOTS_BLOCKED",
        response.status,
      );
    }
    return true;
  }
  return false;
}

async function renderAllowedPage(
  renderer: PublicPageRenderer,
  policyFetcher: FetchLike,
  targetUrl: string,
  policyVerified: boolean,
  request: RenderedPageRequest = {},
  robotsFallback?: RobotsFallback,
  robotsOverride = false,
) {
  if (!policyVerified) {
    throw new SourceAcquisitionError(
      "The Firecrawl page transport requires a retrievable robots policy.",
      "ROBOTS_UNAVAILABLE",
    );
  }
  const rendered = await renderer(targetUrl, request);
  const finalUrl = normalizePublicFetchUrl(rendered.finalUrl);
  if (finalUrl !== targetUrl && !robotsOverride) {
    const finalPolicyVerified = await assertRobotsAllowed(
      policyFetcher,
      new URL(finalUrl),
      robotsFallback,
    );
    if (!finalPolicyVerified) {
      throw new SourceAcquisitionError(
        "The rendered redirect target has no retrievable robots policy.",
        "ROBOTS_UNAVAILABLE",
      );
    }
  }
  return { ...rendered, finalUrl };
}

function assertCollectableResponse(response: Response) {
  if (response.status === 401 || response.status === 403) {
    throw new SourceAcquisitionError(
      "The source requires authentication or blocks access.",
      "AUTHENTICATION_REQUIRED",
      response.status,
    );
  }
  if (!response.ok) {
    throw new SourceAcquisitionError(
      `The source returned HTTP ${response.status}.`,
      "SOURCE_HTTP_ERROR",
      response.status,
    );
  }
  const contentType = response.headers.get("content-type");
  const supported =
    contentType == null ||
    /^(text\/html|text\/plain|application\/xhtml\+xml|application\/(?:rss|atom)\+xml|application\/xml|text\/xml)(?:;|$)/i.test(contentType);
  if (!supported) {
    throw new SourceAcquisitionError(
      "This evidence format is not supported in v1.",
      "UNSUPPORTED_CONTENT_TYPE",
      response.status,
    );
  }
  return contentType;
}

export interface ResolvedRedirectChain {
  requestedUrl: string;
  finalUrl: string;
  response: Response;
  redirectCount: number;
  transport: AcquiredDocument["transport"];
  providerCredits: number | null;
}

// The robots-check + redirect-following half of acquirePublicDocument,
// stopping as soon as a terminal (non-redirect) response is reached --
// before body download/extraction. Exported so a cheap "where does this
// link actually go" step (D2 Sequence 2's link resolution) can reuse the
// exact same robots-compliance and bounded-redirect behavior as full CI
// collection, without paying for a body fetch it doesn't need. Passing
// `renderer: null` forces the plain-HTTP path even when Firecrawl is
// configured server-wide -- resolution should never silently spend
// Firecrawl credits just to find a final URL.
export async function resolveRedirectChain(
  inputUrl: string,
  options: {
    fetcher?: FetchLike;
    renderer?: PublicPageRenderer | null;
    etag?: string | null;
    lastModified?: string | null;
    preserveCampaignParameters?: boolean;
    acceptRedirectTarget?: (url: string) => boolean;
    robotsFallback?: RobotsFallback | null;
    /** A person's approval for this host (ci_host_access); never set by default. */
    robotsOverride?: boolean;
  } = {},
): Promise<ResolvedRedirectChain> {
  const fetcher = options.fetcher ?? fetch;
  const robotsFallback = options.robotsFallback === null
    ? undefined
    : options.robotsFallback ?? await configuredRobotsFallback(Boolean(options.fetcher));
  const renderer =
    options.renderer === null
      ? undefined
      : options.renderer ?? await configuredRenderer(Boolean(options.fetcher));
  const requestedUrl = normalizePublicFetchUrl(inputUrl, options.preserveCampaignParameters);
  let currentUrl = requestedUrl;
  const checkRobots = async (url: string) => options.robotsOverride || await assertRobotsAllowed(fetcher, new URL(url), robotsFallback);
  let policyVerified = await checkRobots(currentUrl);

  for (let redirectCount = 0; redirectCount <= CI_FETCH_LIMITS.maxRedirects; redirectCount += 1) {
    let response: Response;
    let transport: AcquiredDocument["transport"] = "direct";
    let providerCredits: number | null = null;
    let rendered: Awaited<ReturnType<typeof renderAllowedPage>> | null = null;
    if (renderer) {
      try {
        rendered = await renderAllowedPage(
          renderer,
          fetcher,
          currentUrl,
          policyVerified,
          { etag: options.etag, lastModified: options.lastModified },
          robotsFallback,
          options.robotsOverride,
        );
      } catch (error) {
        // A renderer outage or rejection must not sink the source: the robots
        // policy is already verified, so retry over plain HTTP. Policy and
        // size errors still surface.
        const recoverable =
          error instanceof SourceAcquisitionError &&
          error.code.startsWith("RENDERER_") &&
          error.code !== "RENDERER_NOT_CONFIGURED" &&
          policyVerified;
        if (!recoverable) throw error;
      }
    }
    if (rendered) {
      response = rendered.response;
      currentUrl = rendered.finalUrl;
      transport = "firecrawl";
      providerCredits = rendered.providerCredits;
    } else {
      // Direct collection remains the no-credential fallback. When Firecrawl
      // is configured, the renderer branch above is the primary page transport.
      try {
        const headers = new Headers({
          accept: "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/xml;q=0.8,text/plain;q=0.9",
          "user-agent": CI_FETCH_USER_AGENT,
        });
        if (options.etag) headers.set("if-none-match", options.etag);
        if (options.lastModified) {
          headers.set("if-modified-since", options.lastModified);
        }
        await politeWait(fetcher, new URL(currentUrl));
        response = await fetcher(currentUrl, {
          headers,
          redirect: "manual",
          signal: timeoutSignal(CI_FETCH_LIMITS.timeoutMs),
        });
      } catch (error) {
        if (error instanceof SourceAcquisitionError) throw error;
        const timedOut =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        throw new SourceAcquisitionError(
          timedOut ? "The source request timed out." : "The source could not be fetched.",
          timedOut ? "SOURCE_TIMEOUT" : "SOURCE_FETCH_FAILED",
        );
      }
    }

    // 304 is deliberately excluded from the redirect-continue branch below --
    // it is a terminal response (caller decides what "unchanged" means), the
    // same precedence acquirePublicDocument relied on before this was split out.
    if (response.status !== 304 && response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new SourceAcquisitionError(
          "The source returned an invalid redirect.",
          "INVALID_REDIRECT",
          response.status,
        );
      }
      if (redirectCount === CI_FETCH_LIMITS.maxRedirects) {
        throw new SourceAcquisitionError(
          "The source exceeded the redirect limit.",
          "REDIRECT_LIMIT_EXCEEDED",
          response.status,
        );
      }
      currentUrl = normalizePublicFetchUrl(
        new URL(location, currentUrl).toString(),
        options.preserveCampaignParameters,
      );
      if (options.acceptRedirectTarget?.(currentUrl)) {
        return {
          requestedUrl,
          finalUrl: currentUrl,
          response,
          redirectCount: redirectCount + 1,
          transport,
          providerCredits,
        };
      }
      policyVerified = await checkRobots(currentUrl);
      continue;
    }

    const clientRedirect = response.status >= 200 && response.status < 300
      ? await discoverClientRedirect(response)
      : null;
    if (clientRedirect) {
      if (redirectCount === CI_FETCH_LIMITS.maxRedirects) {
        throw new SourceAcquisitionError(
          "The source exceeded the redirect limit.",
          "REDIRECT_LIMIT_EXCEEDED",
          response.status,
        );
      }
      currentUrl = normalizePublicFetchUrl(
        new URL(clientRedirect, currentUrl).toString(),
        options.preserveCampaignParameters,
      );
      if (options.acceptRedirectTarget?.(currentUrl)) {
        return {
          requestedUrl,
          finalUrl: currentUrl,
          response,
          redirectCount: redirectCount + 1,
          transport,
          providerCredits,
        };
      }
      policyVerified = await checkRobots(currentUrl);
      continue;
    }

    return { requestedUrl, finalUrl: currentUrl, response, redirectCount, transport, providerCredits };
  }

  throw new SourceAcquisitionError(
    "The source could not be fetched.",
    "SOURCE_FETCH_FAILED",
  );
}

/** A feed or sitemap becomes dated evidence lines: "2025-10-14 · Title · URL". */
function feedDocument(xml: string, feed: NonNullable<ReturnType<typeof parseFeed>>, finalUrl: string) {
  const channelTitle = xml.match(/<(?:channel|feed)\b[^>]*>[\s\S]*?<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = channelTitle
    ? normalizeEvidenceText(channelTitle.replace(/<!\[CDATA\[|\]\]>/g, "")).slice(0, 160)
    : new URL(finalUrl).hostname;
  const text = feed.entries
    .map((entry) => [entry.publishedAt?.slice(0, 10), entry.title, entry.url].filter(Boolean).join(" · "))
    .join("\n");
  return { title, language: null, text: normalizeEvidenceText(text) };
}

export async function acquirePublicDocument(
  inputUrl: string,
  options: {
    fetcher?: FetchLike;
    renderer?: PublicPageRenderer | null;
    etag?: string | null;
    lastModified?: string | null;
    robotsFallback?: RobotsFallback | null;
    robotsOverride?: boolean;
  } = {},
): Promise<AcquiredDocument> {
  const { requestedUrl, finalUrl, response, transport, providerCredits } =
    await resolveRedirectChain(inputUrl, options);

  if (response.status === 304) {
    return {
      status: "unchanged",
      requestedUrl,
      finalUrl,
      httpStatus: 304,
      contentType: response.headers.get("content-type"),
      etag: response.headers.get("etag") ?? options.etag ?? null,
      lastModified:
        response.headers.get("last-modified") ?? options.lastModified ?? null,
      title: "",
      language: null,
      originalContent: "",
      normalizedContent: "",
      originalHash: "",
      normalizedHash: "",
      transport,
      providerCredits,
    };
  }

  const contentType = assertCollectableResponse(response);
  const originalContent = await readBoundedText(
    response,
    CI_FETCH_LIMITS.maxResponseBytes,
  );
  const isHtml =
    contentType == null || /html|xhtml/i.test(contentType);
  const feed = !isHtml || /^\s*<\?xml/i.test(originalContent)
    ? parseFeed(originalContent, finalUrl)
    : null;
  if (!isHtml && !feed && /xml/i.test(contentType ?? "")) {
    throw new SourceAcquisitionError(
      "This evidence format is not supported in v1.",
      "UNSUPPORTED_CONTENT_TYPE",
      response.status,
    );
  }
  const extracted = feed
    ? feedDocument(originalContent, feed, finalUrl)
    : isHtml
    ? extractHtmlDocument(originalContent)
    : {
        title: new URL(finalUrl).hostname,
        language: null,
        text: normalizeEvidenceText(originalContent),
      };
  if (!extracted.text) {
    throw new SourceAcquisitionError(
      "No readable evidence text could be extracted.",
      "EMPTY_EXTRACTED_CONTENT",
      response.status,
    );
  }
  return {
    status: "captured",
    requestedUrl,
    finalUrl,
    httpStatus: response.status,
    contentType,
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
    title: descriptiveTitle(extracted.title, finalUrl),
    language: extracted.language,
    originalContent,
    normalizedContent: extracted.text,
    originalHash: await sha256(originalContent),
    normalizedHash: await sha256(extracted.text),
    transport,
    providerCredits,
  };
}

/**
 * A page a browser-based capture tool returned for a URL the direct fetch could not
 * read. Same extraction and hashing as a direct capture, so the evidence is equivalent.
 */
export async function acquiredDocumentFromHtml(input: {
  requestedUrl: string;
  finalUrl: string;
  html: string;
  httpStatus?: number;
  contentType?: string | null;
  transport: AcquiredDocument["transport"];
  providerCredits?: number | null;
}): Promise<AcquiredDocument> {
  const originalContent = input.html.slice(0, CI_FETCH_LIMITS.maxResponseBytes);
  const extracted = extractHtmlDocument(originalContent);
  if (!extracted.text) {
    throw new SourceAcquisitionError("No readable evidence text could be extracted.", "EMPTY_EXTRACTED_CONTENT", input.httpStatus ?? 200);
  }
  const finalUrl = normalizePublicFetchUrl(input.finalUrl);
  return {
    status: "captured",
    requestedUrl: input.requestedUrl,
    finalUrl,
    httpStatus: input.httpStatus ?? 200,
    contentType: input.contentType ?? "text/html; charset=utf-8",
    etag: null,
    lastModified: null,
    title: descriptiveTitle(extracted.title, finalUrl),
    language: extracted.language,
    originalContent,
    normalizedContent: extracted.text,
    originalHash: await sha256(originalContent),
    normalizedHash: await sha256(extracted.text),
    transport: input.transport,
    providerCredits: input.providerCredits ?? null,
  };
}

// Separate from CI_FETCH_LIMITS.maxResponseBytes on purpose: that 1MB constant
// is shared with general competitor collection, and D2 Sequence 3's captured
// PDFs (spec sheets, decks) routinely exceed it.
export const EMAIL_LINK_CONTENT_LIMITS = {
  maxBytes: 8_000_000,
} as const;

export interface ClassifiedContentCapture {
  finalUrl: string;
  contentType: string;
  bytes: Uint8Array;
  normalizedText: string;
  title: string;
}

// D2 Sequence 3's capture step: like acquirePublicDocument, but preserves raw
// bytes (for Storage) and branches to PDF text extraction, instead of always
// decoding straight to a string. Kept as its own function rather than widening
// acquirePublicDocument, which stays HTML/plain-text-only for its existing
// caller (competitor collection). Never renders via Firecrawl -- this is a
// bounded evidence fetch, not a page render.
export async function fetchClassifiedContent(
  inputUrl: string,
  options: { fetcher?: FetchLike } = {},
): Promise<ClassifiedContentCapture> {
  const { finalUrl, response } = await resolveRedirectChain(inputUrl, {
    fetcher: options.fetcher,
    renderer: null,
  });

  if (response.status === 401 || response.status === 403) {
    throw new SourceAcquisitionError(
      "The source requires authentication or blocks access.",
      "AUTHENTICATION_REQUIRED",
      response.status,
    );
  }
  if (!response.ok) {
    throw new SourceAcquisitionError(
      `The source returned HTTP ${response.status}.`,
      "SOURCE_HTTP_ERROR",
      response.status,
    );
  }

  const contentType = response.headers.get("content-type") ?? "application/octet-stream";
  const bytes = await readBoundedBytes(response, EMAIL_LINK_CONTENT_LIMITS.maxBytes);
  const hostnameTitle = new URL(finalUrl).hostname;

  let normalizedText: string;
  let title = hostnameTitle;
  if (/^application\/pdf(?:;|$)/i.test(contentType)) {
    // unpdf/PDF.js can transfer (detach) the buffer it's handed, so pass a
    // copy -- `bytes` itself still needs to reach Storage intact afterward.
    const pdf = await getDocumentProxy(bytes.slice());
    const { text } = await extractText(pdf, { mergePages: true });
    normalizedText = normalizeEvidenceText(text);
  } else if (/^(text\/html|application\/xhtml\+xml)(?:;|$)/i.test(contentType)) {
    const extracted = extractHtmlDocument(new TextDecoder().decode(bytes));
    normalizedText = extracted.text;
    title = descriptiveTitle(extracted.title, finalUrl);
  } else if (/^text\/plain(?:;|$)/i.test(contentType)) {
    normalizedText = normalizeEvidenceText(new TextDecoder().decode(bytes));
  } else {
    throw new SourceAcquisitionError(
      "This evidence format is not supported in v1.",
      "UNSUPPORTED_CONTENT_TYPE",
      response.status,
    );
  }

  if (!normalizedText) {
    throw new SourceAcquisitionError(
      "No readable evidence text could be extracted.",
      "EMPTY_EXTRACTED_CONTENT",
      response.status,
    );
  }

  return { finalUrl, contentType, bytes, normalizedText, title };
}
