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
 * provider. Neither implementation falls back to the other; failures are reported.
 */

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
        const result = await client.map(rootUrl, { limit, sitemap: "include", integration: "pmm-os" });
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
          proxy: FIRECRAWL_PROXY_BY_LEVEL[level], integration: "pmm-os",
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
  /** Names of the stealth/proxy launch parameters; they must be verified against Browserless's Launch Parameters page. */
  stealthParams?: Record<string, string>;
  proxyParams?: Record<string, string>;
}

const DEFAULT_BROWSERLESS = "https://production-sfo.browserless.io";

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
  const levelParams = (level: EscalationLevel) => ({
    ...(level >= 2 ? options.stealthParams ?? { stealth: "true" } : {}),
    ...(level >= 3 ? options.proxyParams ?? { proxy: "residential" } : {}),
  });
  const call = async (path: string, level: EscalationLevel, payload: Record<string, unknown>) => {
    let response: Response;
    try {
      response = await fetcher(endpoint(path, levelParams(level)), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/html, text/plain" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new DocDiscoveryError(
        redactSecrets(`Browserless request failed${error instanceof Error ? `: ${error.message}` : ""}`, [options.token]),
        "CAPTURE_PROVIDER_FAILED",
        502,
      );
    }
    const retryAfter = Number(response.headers.get("retry-after"));
    return { response, retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null };
  };
  return {
    provider: "browserless",
    async mapStructure(rootUrl, { level, limit }) {
      const { response, retryAfterMs } = await call("/map", level, { url: rootUrl, limit });
      if (!response.ok) {
        return { entries: [], structureSource: "navigation", transport: "browserless", httpStatus: response.status, body: "", retryAfterMs };
      }
      const data = (await response.json().catch(() => ({}))) as { links?: Array<string | MappedEntry>; urls?: Array<string | MappedEntry> };
      const raw = data.links ?? data.urls ?? [];
      const entries = raw.map((item) => (typeof item === "string" ? { url: item } : item));
      return { entries, structureSource: "navigation", transport: "browserless", httpStatus: 200, body: "", retryAfterMs };
    },
    async fetchPage(url, { level }) {
      // /unblock only at the top of the ladder; /smart-scrape has its own fallbacks.
      const path = level >= 3 ? "/unblock" : level === 0 ? "/content" : "/smart-scrape";
      const { response, retryAfterMs } = await call(path, level, level >= 3 ? { url, content: true, cookies: false, screenshot: false, browserWSEndpoint: false } : { url, formats: ["html", "markdown"] });
      const text = await response.text();
      let body = text;
      if (path !== "/content") {
        try {
          const parsed = JSON.parse(text) as { content?: string; html?: string; markdown?: string };
          body = parsed.html ?? parsed.content ?? parsed.markdown ?? "";
        } catch { /* plain body */ }
      }
      return {
        httpStatus: response.status, finalUrl: url,
        contentType: response.headers.get("content-type") ?? "text/html; charset=utf-8",
        body, transport: "browserless", credits: null, retryAfterMs,
      };
    },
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
