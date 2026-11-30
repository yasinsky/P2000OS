import { FIRECRAWL_INTEGRATION_TAG } from "../firecrawl-integration";
import {
  CAPTURE_PROVIDERS,
  DocDiscoveryError,
  redactSecrets,
  type CaptureProvider,
  type EscalationLevel,
  type StructureSource,
  type TransportUsed,
} from "./domain";

/**
 * One internal transport interface for both capture tools. The loop never branches on
 * provider. Implementations never fall back to each other; the one exception is
 * `withProviderFallback`, which moves to Firecrawl only when Browserless itself reports
 * a plan or rate limit (HTTP 402/429 on the provider call, never a target-site status).
 */

/** Code of the error a transport throws when the provider (not the target site) refuses for plan or rate reasons. */
export const CAPTURE_PROVIDER_LIMIT = "CAPTURE_PROVIDER_LIMIT";

export interface MappedEntry {
  url: string;
  title?: string | null;
  description?: string | null;
  lastModified?: string | null;
}

export interface MapOutcome {
  entries: MappedEntry[];
  structureSource: StructureSource;
  transport: TransportUsed;
  httpStatus: number;
  /** Provider text used only for block detection; never stored. */
  body: string;
  retryAfterMs: number | null;
}

export interface PageOutcome {
  httpStatus: number;
  finalUrl: string;
  contentType: string;
  body: string;
  transport: TransportUsed;
  credits: number | null;
  retryAfterMs: number | null;
}

export interface CaptureTransport {
  readonly provider: CaptureProvider;
  mapStructure(rootUrl: string, options: { level: EscalationLevel; limit: number }): Promise<MapOutcome>;
  fetchPage(url: string, options: { level: EscalationLevel }): Promise<PageOutcome>;
}

// --- Firecrawl ------------------------------------------------------------------

export interface FirecrawlMapClient {
  map(url: string, options: { limit: number; sitemap: "include" | "only" | "skip"; integration: string }): Promise<{
    links?: Array<{ url: string; title?: string; description?: string }>;
  }>;
  scrape(url: string, options: {
    formats: Array<"rawHtml" | "markdown">;
    onlyMainContent: boolean;
    maxAge: number;
    timeout: number;
    proxy: string;
    integration: string;
  }): Promise<{
    markdown?: string; rawHtml?: string; html?: string;
    metadata?: { url?: string; sourceURL?: string; statusCode?: number; contentType?: string; creditsUsed?: number };
  }>;
}

const FIRECRAWL_PROXY_BY_LEVEL: Record<EscalationLevel, string> = { 0: "basic", 1: "auto", 2: "stealth", 3: "enhanced" };

function statusOf(error: unknown): number {
  const status = error && typeof error === "object" && "status" in error ? Number((error as { status: unknown }).status) : NaN;
  return Number.isFinite(status) ? status : 502;
}

export function createFirecrawlCaptureTransport(client: FirecrawlMapClient, secrets: readonly string[] = []): CaptureTransport {
  const fail = (error: unknown, what: string): never => {
    throw new DocDiscoveryError(
      redactSecrets(`Firecrawl ${what} failed${error instanceof Error ? `: ${error.message}` : ""}`, secrets),
      "CAPTURE_PROVIDER_FAILED",
      502,
    );
  };
  return {
    provider: "firecrawl",
    async mapStructure(rootUrl, { limit }) {
      try {
        const result = await client.map(rootUrl, { limit, sitemap: "include", integration: FIRECRAWL_INTEGRATION_TAG });
        const entries = (result.links ?? []).map((link) => ({ url: link.url, title: link.title ?? null, description: link.description ?? null }));
        return { entries, structureSource: "sitemap", transport: "firecrawl", httpStatus: 200, body: "", retryAfterMs: null };
      } catch (error) {
        const status = statusOf(error);
        if (status === 403 || status === 429 || status >= 500) {
          return { entries: [], structureSource: "sitemap", transport: "firecrawl", httpStatus: status, body: "", retryAfterMs: null };
        }
        return fail(error, "map");
      }
    },
    async fetchPage(url, { level }) {
      try {
        const doc = await client.scrape(url, {
          formats: ["rawHtml", "markdown"], onlyMainContent: false, maxAge: 0, timeout: 15_000,
          proxy: FIRECRAWL_PROXY_BY_LEVEL[level], integration: FIRECRAWL_INTEGRATION_TAG,
        });
        const body = doc.rawHtml ?? doc.html ?? doc.markdown ?? "";
        return {
          httpStatus: doc.metadata?.statusCode ?? 200,
          finalUrl: doc.metadata?.url ?? doc.metadata?.sourceURL ?? url,
          contentType: doc.metadata?.contentType ?? "text/html; charset=utf-8",
          body, transport: "firecrawl", credits: doc.metadata?.creditsUsed ?? null, retryAfterMs: null,
        };
      } catch (error) {
        const status = statusOf(error);
        if (status === 403 || status === 429 || status >= 500) {
          return { httpStatus: status, finalUrl: url, contentType: "text/plain", body: "", transport: "firecrawl", credits: 0, retryAfterMs: null };
        }
        return fail(error, "page capture");
      }
    },
  };
}

// --- Browserless ----------------------------------------------------------------

export interface BrowserlessOptions {
  token: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
}

const DEFAULT_BROWSERLESS = "https://production-sfo.browserless.io";

// Verified against docs.browserless.io (2026-10-29): /map and /smart-scrape take `proxy` ("datacenter" |
// "residential") in the JSON body; /unblock takes `proxy=residential` as a query parameter; `stealth=true`
// is a launch query parameter. /map is available on Cloud plans only.
export function createBrowserlessCaptureTransport(options: BrowserlessOptions): CaptureTransport {
  const fetcher = options.fetcher ?? fetch;
  const base = (options.baseUrl ?? DEFAULT_BROWSERLESS).replace(/\/$/, "");
  // The API token travels as a query parameter, so it never reaches an error, log or manifest unredacted.
  const endpoint = (path: string, extra: Record<string, string> = {}) => {
    const url = new URL(`${base}${path}`);
    url.searchParams.set("token", options.token);
    for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
    return url.toString();
  };
  const launch = (level: EscalationLevel): Record<string, string> => (level >= 2 ? { stealth: "true" } : {});
  const proxyFor = (level: EscalationLevel) => (level >= 2 ? "residential" : "datacenter");
  const fail = (message: string): never => {
    throw new DocDiscoveryError(redactSecrets(message, [options.token]), "CAPTURE_PROVIDER_FAILED", 502);
  };
  const call = async (path: string, query: Record<string, string>, payload: Record<string, unknown>) => {
    let response: Response;
    try {
      response = await fetcher(endpoint(path, query), {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(45_000),
      });
    } catch (error) {
      return fail(`Browserless request failed${error instanceof Error ? `: ${error.message}` : ""}`);
    }
    // 402/429 on the provider call itself mean the plan or rate limit is hit, not that the target blocked us.
    if (response.status === 402 || response.status === 429) {
      throw new DocDiscoveryError(redactSecrets(`Browserless ${response.status === 402 ? "plan limit reached" : "rate limit reached"} on ${path} (HTTP ${response.status}).`, [options.token]), CAPTURE_PROVIDER_LIMIT, 502);
    }
    // 401/403/404 on the provider call itself are credential, plan or endpoint problems, never a target block.
    if ([401, 403, 404].includes(response.status)) fail(`Browserless rejected the ${path} request (HTTP ${response.status}); check the token and plan.`);
    const retryAfter = Number(response.headers.get("retry-after"));
    return { response, retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null };
  };
  return {
    provider: "browserless",
    async mapStructure(rootUrl, { level, limit }) {
      const { response, retryAfterMs } = await call("/map", launch(level), {
        url: rootUrl, limit: Math.min(Math.max(limit, 1), 5000), sitemap: "include", includeSubdomains: true, ignoreQueryParameters: true, proxy: proxyFor(level),
      });
      if (!response.ok) return { entries: [], structureSource: "navigation", transport: "browserless", httpStatus: response.status, body: "", retryAfterMs };
      const data = (await response.json().catch(() => ({}))) as { success?: boolean; links?: Array<string | MappedEntry> };
      if (data.success === false) return { entries: [], structureSource: "navigation", transport: "browserless", httpStatus: 502, body: "", retryAfterMs };
      const entries = (data.links ?? []).map((item) => (typeof item === "string" ? { url: item } : item));
      return { entries, structureSource: "sitemap", transport: "browserless", httpStatus: 200, body: "", retryAfterMs };
    },
    async fetchPage(url, { level }) {
      if (level >= 3) {
        // Challenge/bot-detection bypass. The response carries no target status: content present means success.
        const { response, retryAfterMs } = await call("/unblock", { ...launch(level), proxy: "residential" }, { url, content: true, cookies: false, screenshot: false, browserWSEndpoint: false });
        const data = (await response.json().catch(() => ({}))) as { content?: string | null };
        const content = typeof data.content === "string" ? data.content : "";
        return { httpStatus: response.ok && content ? 200 : response.ok ? 403 : response.status, finalUrl: url, contentType: "text/html; charset=utf-8", body: content, transport: "browserless", credits: null, retryAfterMs };
      }
      const { response, retryAfterMs } = await call("/smart-scrape", launch(level), { url, formats: ["html"], proxy: proxyFor(level) });
      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; statusCode?: number | null; content?: unknown; contentType?: string | null };
      const content = typeof data.content === "string" ? data.content : data.content ? JSON.stringify(data.content) : "";
      // statusCode is the target site's status; the provider's own HTTP status only matters when the call failed.
      const httpStatus = typeof data.statusCode === "number" ? data.statusCode : response.ok ? (data.ok === false ? 502 : 200) : response.status;
      return { httpStatus, finalUrl: url, contentType: data.contentType ?? "text/html; charset=utf-8", body: content, transport: "browserless", credits: null, retryAfterMs };
    },
  };
}

// --- Limit fallback ---------------------------------------------------------------

const DEFAULT_LIMIT_COOLDOWN_MS = 60_000;

/**
 * Uses `fallback` for a call when `primary` throws CAPTURE_PROVIDER_LIMIT. After a limit the
 * primary is skipped for a cooldown so one exhausted plan does not add a failed call to every page.
 * Other errors, and target-site statuses, are never redirected. Outcomes keep the `transport`
 * of the tool that actually served them, so stored evidence records the real source.
 */
export function withProviderFallback(
  primary: CaptureTransport,
  fallback: CaptureTransport,
  options: { cooldownMs?: number; now?: () => number } = {},
): CaptureTransport {
  const now = options.now ?? Date.now;
  const cooldownMs = options.cooldownMs ?? DEFAULT_LIMIT_COOLDOWN_MS;
  let skipUntil = 0;
  const run = async <T>(call: (transport: CaptureTransport) => Promise<T>): Promise<T> => {
    if (now() < skipUntil) return call(fallback);
    try {
      return await call(primary);
    } catch (error) {
      if (!(error instanceof DocDiscoveryError) || error.code !== CAPTURE_PROVIDER_LIMIT) throw error;
      skipUntil = now() + cooldownMs;
      return call(fallback);
    }
  };
  return {
    provider: primary.provider,
    mapStructure: (rootUrl, opts) => run((transport) => transport.mapStructure(rootUrl, opts)),
    fetchPage: (url, opts) => run((transport) => transport.fetchPage(url, opts)),
  };
}

// --- Selection --------------------------------------------------------------------

export interface CaptureAvailability {
  provider: CaptureProvider;
  available: boolean;
  /** Why an option is disabled; shown beside the control. */
  reason: string | null;
}

export function captureAvailability(env: Record<string, string | undefined>): CaptureAvailability[] {
  return [
    {
      provider: "firecrawl",
      available: Boolean(env.FIRECRAWL_API_KEY?.trim()),
      reason: env.FIRECRAWL_API_KEY?.trim() ? null : "FIRECRAWL_API_KEY is not configured.",
    },
    {
      provider: "browserless",
      available: Boolean(env.BROWSERLESS_API_TOKEN?.trim()),
      reason: env.BROWSERLESS_API_TOKEN?.trim() ? null : "BROWSERLESS_API_TOKEN is not configured.",
    },
  ];
}

/** An unconfigured tool cannot be selected, and there is no automatic cross-provider fallback. */
export function assertSelectable(provider: string, env: Record<string, string | undefined>): CaptureProvider {
  if (!(CAPTURE_PROVIDERS as readonly string[]).includes(provider)) {
    throw new DocDiscoveryError("Choose Firecrawl or Browserless.", "CAPTURE_TOOL_INVALID", 400);
  }
  const option = captureAvailability(env).find((item) => item.provider === provider)!;
  if (!option.available) throw new DocDiscoveryError(option.reason ?? "This capture tool is not configured.", "CAPTURE_TOOL_UNAVAILABLE", 409);
  return option.provider;
}

export interface CaptureSettingsStore {
  getSelected(): Promise<CaptureProvider>;
  setSelected(provider: CaptureProvider, at: string): Promise<void>;
}

export interface CaptureToolRegistry {
  firecrawl?: CaptureTransport;
  browserless?: CaptureTransport;
}

/** The transport for a job is resolved once at job start; changing the toggle never alters a running job. */
export async function resolveJobTransport(store: CaptureSettingsStore, registry: CaptureToolRegistry): Promise<CaptureTransport> {
  const selected = await store.getSelected();
  const transport = registry[selected];
  if (!transport) {
    throw new DocDiscoveryError(`${selected} is selected but not configured; change the capture tool and retry.`, "CAPTURE_TOOL_UNAVAILABLE", 409);
  }
  return transport;
}
