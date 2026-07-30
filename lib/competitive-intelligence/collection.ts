import {
  extractHtmlDocument,
  normalizeEvidenceText,
  sha256,
} from "./content";
import type { UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { CiValidationError } from "./types";
import { normalizePublicUrl } from "./validation";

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
  transport: "direct" | "scrapingbee";
  providerCredits: number | null;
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

function numericHeader(response: Response, name: string) {
  const raw = response.headers.get(name);
  if (raw == null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function createScrapingBeeRenderer(options: {
  apiKey: string;
  fetcher?: FetchLike;
  endpoint?: string;
  telemetry?: UsageEventTelemetry;
  now?: () => Date;
  id?: () => string;
  premiumProxy?: boolean;
}): PublicPageRenderer {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new SourceAcquisitionError(
      "The ScrapingBee page transport is not configured.",
      "RENDERER_NOT_CONFIGURED",
    );
  }
  const fetcher = options.fetcher ?? fetch;
  const endpoint = options.endpoint ?? "https://app.scrapingbee.com/api/v1";
  return async (targetUrl, request = {}) => {
    const apiUrl = new URL(endpoint);
    // URLSearchParams encodes the complete target URL as one query value. This
    // prevents target query parameters from becoming ScrapingBee arguments.
    apiUrl.searchParams.set("url", targetUrl);
    apiUrl.searchParams.set("render_js", "true");
    apiUrl.searchParams.set("transparent_status_code", "true");
    apiUrl.searchParams.set("block_resources", "true");
    apiUrl.searchParams.set("wait_browser", "domcontentloaded");
    apiUrl.searchParams.set("timeout", "15000");
    apiUrl.searchParams.set("tag", "pmm-os-competitive-intelligence");
    if (options.premiumProxy) {
      apiUrl.searchParams.set("premium_proxy", "true");
    }
    const headers: Record<string, string> = {
      authorization: `Bearer ${apiKey}`,
      accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
    };
    if (request.etag || request.lastModified) {
      apiUrl.searchParams.set("forward_headers", "true");
      if (request.etag) headers["Spb-If-None-Match"] = request.etag;
      if (request.lastModified) {
        headers["Spb-If-Modified-Since"] = request.lastModified;
      }
    }

    for (
      let attemptIndex = 0;
      attemptIndex < CI_FETCH_LIMITS.rendererMaxAttempts;
      attemptIndex += 1
    ) {
      const startedAt = Date.now();
      const eventId = (options.id ?? (() => crypto.randomUUID()))();
      let response: Response;
      try {
        response = await fetcher(apiUrl, {
          headers,
          signal: timeoutSignal(CI_FETCH_LIMITS.rendererTimeoutMs),
        });
      } catch (error) {
        const timedOut =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        await options.telemetry?.reportUsageEvent({
          external_event_id: `scrapingbee:${eventId}`,
          timestamp: (options.now ?? (() => new Date()))().toISOString(),
          project: "pmm-os",
          module: "competitor-intelligence",
          workflow: "public-source-collection",
          task: "rendered-page-collection",
          provider: "scrapingbee",
          model: "html-api-render-js",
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
            operation: "rendered_page_collection",
            premium_proxy: Boolean(options.premiumProxy),
            provider_error_code: timedOut
              ? "RENDERER_TIMEOUT"
              : "RENDERER_UNAVAILABLE",
          },
          raw_usage: {},
        });
        throw new SourceAcquisitionError(
          timedOut
            ? "The ScrapingBee page request timed out."
            : "The ScrapingBee page transport is unavailable.",
          timedOut ? "RENDERER_TIMEOUT" : "RENDERER_UNAVAILABLE",
        );
      }

      const hasTargetStatus = response.headers.has("spb-initial-status-code");
      const providerCredits =
        numericHeader(response, "spb-cost") ??
        numericHeader(response, "spb-auto-cost");
      await options.telemetry?.reportUsageEvent({
        external_event_id: `scrapingbee:${eventId}`,
        timestamp: (options.now ?? (() => new Date()))().toISOString(),
        project: "pmm-os",
        module: "competitor-intelligence",
        workflow: "public-source-collection",
        task: "rendered-page-collection",
        provider: "scrapingbee",
        model: "html-api-render-js",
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
        request_id:
          response.headers.get("spb-request-id") ??
          response.headers.get("x-request-id") ??
          undefined,
        trace_id: eventId,
        metadata: {
          operation: "rendered_page_collection",
          premium_proxy: Boolean(options.premiumProxy),
          provider_credits: providerCredits,
          target_status: Number(
            response.headers.get("spb-initial-status-code") ?? response.status,
          ),
        },
        raw_usage: {
          provider_credits: providerCredits,
        },
      });
      if (!hasTargetStatus && !response.ok) {
        const isRetryableProviderFailure = response.status >= 500;
        if (
          isRetryableProviderFailure &&
          attemptIndex + 1 < CI_FETCH_LIMITS.rendererMaxAttempts
        ) {
          continue;
        }
        const code =
          response.status === 401
            ? "RENDERER_AUTHENTICATION_FAILED"
            : response.status === 429
              ? "RENDERER_RATE_LIMITED"
              : isRetryableProviderFailure
                ? "RENDERER_UNAVAILABLE"
                : "RENDERER_REQUEST_REJECTED";
        throw new SourceAcquisitionError(
          "The ScrapingBee page transport could not complete the request.",
          code,
          response.status,
        );
      }

      return {
        response,
        finalUrl: response.headers.get("spb-resolved-url") ?? targetUrl,
        providerCredits,
      };
    }

    throw new SourceAcquisitionError(
      "The ScrapingBee page transport exhausted its retry limit.",
      "RENDERER_UNAVAILABLE",
    );
  };
}

async function configuredRenderer(fetcherWasInjected: boolean) {
  if (fetcherWasInjected) return undefined;
  if (
    process.env.COMPETITIVE_INTELLIGENCE_SCRAPINGBEE_ENABLED !== "true"
  ) {
    return undefined;
  }
  return import("./collection-server").then(
    (module) => module.getServerScrapingBeeRenderer(),
  );
}

function normalizePublicFetchUrl(input: string) {
  const resolved = new URL(input);
  const preservesDirectorySlash =
    resolved.pathname.length > 1 && resolved.pathname.endsWith("/");
  const normalized = new URL(normalizePublicUrl(resolved.toString()));
  if (preservesDirectorySlash && !normalized.pathname.endsWith("/")) {
    normalized.pathname = `${normalized.pathname}/`;
  }
  return normalized.toString();
}

async function readBoundedText(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new SourceAcquisitionError(
      "The source is larger than the configured evidence limit.",
      "SOURCE_TOO_LARGE",
      response.status,
    );
  }
  if (!response.body) return "";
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
  return new TextDecoder().decode(merged);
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

async function assertRobotsAllowed(fetcher: FetchLike, target: URL) {
  let robotsUrl = new URL("/robots.txt", target.origin);
  for (
    let redirectCount = 0;
    redirectCount <= CI_FETCH_LIMITS.maxRedirects;
    redirectCount += 1
  ) {
    let response: Response;
    try {
      response = await fetcher(robotsUrl, {
        headers: { "user-agent": CI_FETCH_USER_AGENT, accept: "text/plain" },
        redirect: "manual",
        signal: timeoutSignal(Math.min(CI_FETCH_LIMITS.timeoutMs, 5_000)),
      });
    } catch {
      return false;
    }
    if (response.status === 401 || response.status === 403) {
      throw new SourceAcquisitionError(
        "The site blocks automated source access.",
        "ROBOTS_BLOCKED",
        response.status,
      );
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirectCount === CI_FETCH_LIMITS.maxRedirects) return false;
      robotsUrl = new URL(
        normalizePublicFetchUrl(new URL(location, robotsUrl).toString()),
      );
      continue;
    }
    if (!response.ok) {
      return response.status === 404 || response.status === 410;
    }
    const text = await readBoundedText(response, CI_FETCH_LIMITS.maxRobotsBytes);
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
) {
  if (!policyVerified) {
    throw new SourceAcquisitionError(
      "The ScrapingBee page transport requires a retrievable robots policy.",
      "ROBOTS_UNAVAILABLE",
    );
  }
  const rendered = await renderer(targetUrl, request);
  const finalUrl = normalizePublicFetchUrl(rendered.finalUrl);
  if (finalUrl !== targetUrl) {
    const finalPolicyVerified = await assertRobotsAllowed(
      policyFetcher,
      new URL(finalUrl),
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
    /^(text\/html|text\/plain|application\/xhtml\+xml)(?:;|$)/i.test(contentType);
  if (!supported) {
    throw new SourceAcquisitionError(
      "This evidence format is not supported in v1.",
      "UNSUPPORTED_CONTENT_TYPE",
      response.status,
    );
  }
  return contentType;
}

export async function acquirePublicDocument(
  inputUrl: string,
  options: {
    fetcher?: FetchLike;
    renderer?: PublicPageRenderer | null;
    etag?: string | null;
    lastModified?: string | null;
  } = {},
): Promise<AcquiredDocument> {
  const fetcher = options.fetcher ?? fetch;
  const renderer =
    options.renderer === null
      ? undefined
      : options.renderer ?? await configuredRenderer(Boolean(options.fetcher));
  const requestedUrl = normalizePublicUrl(inputUrl);
  let currentUrl = requestedUrl;
  let policyVerified = await assertRobotsAllowed(fetcher, new URL(currentUrl));

  for (let redirectCount = 0; redirectCount <= CI_FETCH_LIMITS.maxRedirects; redirectCount += 1) {
    let response: Response;
    let transport: AcquiredDocument["transport"] = "direct";
    let providerCredits: number | null = null;
    if (renderer) {
      const rendered = await renderAllowedPage(
        renderer,
        fetcher,
        currentUrl,
        policyVerified,
        { etag: options.etag, lastModified: options.lastModified },
      );
      response = rendered.response;
      currentUrl = rendered.finalUrl;
      transport = "scrapingbee";
      providerCredits = rendered.providerCredits;
    } else {
      // TEMPORARY SCRAPINGBEE-PRIMARY EXPERIMENT:
      // Direct page-body acquisition is intentionally disabled whenever the
      // ScrapingBee transport is configured. This complete branch is retained
      // for controlled tests and an explicit rollback without restoring code.
      try {
        const headers = new Headers({
          accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
          "user-agent": CI_FETCH_USER_AGENT,
        });
        if (options.etag) headers.set("if-none-match", options.etag);
        if (options.lastModified) {
          headers.set("if-modified-since", options.lastModified);
        }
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

    if (response.status === 304) {
      return {
        status: "unchanged",
        requestedUrl,
        finalUrl: currentUrl,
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

    if (response.status >= 300 && response.status < 400) {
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
      );
      policyVerified = await assertRobotsAllowed(fetcher, new URL(currentUrl));
      continue;
    }

    const contentType = assertCollectableResponse(response);
    const originalContent = await readBoundedText(
      response,
      CI_FETCH_LIMITS.maxResponseBytes,
    );
    const isHtml =
      contentType == null || /html|xhtml/i.test(contentType);
    const extracted = isHtml
      ? extractHtmlDocument(originalContent)
      : {
          title: new URL(currentUrl).hostname,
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
      finalUrl: currentUrl,
      httpStatus: response.status,
      contentType,
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
      title: extracted.title || new URL(currentUrl).hostname,
      language: extracted.language,
      originalContent,
      normalizedContent: extracted.text,
      originalHash: await sha256(originalContent),
      normalizedHash: await sha256(extracted.text),
      transport,
      providerCredits,
    };
  }

  throw new SourceAcquisitionError(
    "The source could not be fetched.",
    "SOURCE_FETCH_FAILED",
  );
}
