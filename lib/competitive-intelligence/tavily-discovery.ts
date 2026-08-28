import { tavily, type TavilyClient } from "@tavily/core";
import { normalizeEvidenceText } from "./content";
import { normalizePublicUrl } from "./validation";
import type { UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import {
  BLOCKED_SEARCH_DOMAINS,
  MAX_SEARCH_CITATIONS,
  SearchDiscoveryError,
  type CompanySearchCitation,
  type CompanySearchDiscoverer,
} from "./search-discovery";

const TAVILY_MAX_QUERIES = 3;
const TAVILY_MAX_RESULTS_PER_QUERY = 5;
const DEFAULT_TAVILY_TIMEOUT_MS = 60_000;

export interface TavilySearchResult {
  title?: string;
  url?: string;
  content?: string;
}

export interface TavilySearchResponse {
  answer?: string;
  results?: TavilySearchResult[];
  requestId?: string;
  usage?: { credits?: number };
}

export async function runTavilySearch(input: {
  query: string;
  apiKey: string;
  fetcher?: typeof fetch;
  client?: Pick<TavilyClient, "search">;
  timeoutMs?: number;
  searchDepth?: "basic" | "advanced";
  maxResults?: number;
  includeAnswer?: boolean | "advanced";
}): Promise<TavilySearchResponse | null> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TAVILY_TIMEOUT_MS;
  try {
    if (input.fetcher) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await input.fetcher("https://api.tavily.com/search", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${input.apiKey}`,
            "Content-Type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            query: input.query,
            search_depth: input.searchDepth ?? "advanced",
            max_results: input.maxResults ?? TAVILY_MAX_RESULTS_PER_QUERY,
            include_answer: input.includeAnswer ?? "advanced",
            include_usage: true,
          }),
        });
        if (!response.ok) return null;
        const payload = await response.json() as TavilySearchResponse & {
          request_id?: string;
        };
        return { ...payload, requestId: payload.requestId ?? payload.request_id };
      } finally {
        clearTimeout(timeout);
      }
    }
    const client = input.client ?? tavily({
      apiKey: input.apiKey,
      clientName: "pmm-os",
    });
    const payload = await client.search(input.query, {
      searchDepth: input.searchDepth ?? "advanced",
      maxResults: input.maxResults ?? TAVILY_MAX_RESULTS_PER_QUERY,
      includeAnswer: input.includeAnswer ?? "advanced",
      includeUsage: true,
      timeout: Math.max(1, Math.min(60, timeoutMs / 1_000)),
    });
    return {
      answer: payload.answer,
      results: payload.results,
      requestId: payload.requestId,
      usage: payload.usage,
    };
  } catch {
    return null;
  }
}
function isBlockedHost(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^www\./, "");
  return BLOCKED_SEARCH_DOMAINS.some(
    (host) => normalized === host || normalized.endsWith(`.${host}`),
  );
}

function buildTavilyQueries(companyName: string, topics: string[] | undefined) {
  const requestedTopics = (topics ?? [])
    .map((topic) => topic.trim())
    .filter(Boolean)
    .slice(0, TAVILY_MAX_QUERIES);
  if (requestedTopics.length) {
    return requestedTopics.map((topic) => `"${companyName}" ${topic}`);
  }
  return [
    `"${companyName}" company overview products legal entities`,
    `"${companyName}" annual report subsidiaries`,
    `"${companyName}" company profile news`,
  ];
}

// Company research via Tavily's Search API, conforming to the same CompanySearchDiscoverer
// contract as the OpenAI web-search discoverer so callers can use either interchangeably.
export function createCompanyProfileTavilyDiscoverer(options: {
  client?: Pick<TavilyClient, "search">;
  telemetry?: UsageEventTelemetry;
  now?: () => Date;
  timeoutMs?: number;
} = {}): CompanySearchDiscoverer {
  return async (input) => {
    const apiKey = process.env.TAVILY_API_KEY?.trim();
    if (!apiKey) {
      throw new SearchDiscoveryError(
        "Tavily company research is not configured.",
        "SEARCH_DISCOVERY_NOT_CONFIGURED",
      );
    }
    normalizePublicUrl(input.websiteUrl);
    const queries = buildTavilyQueries(input.companyName, input.topics);
    const timeoutMs = options.timeoutMs ?? DEFAULT_TAVILY_TIMEOUT_MS;
    const startedAt = Date.now();

    const responses = await Promise.all(queries.map((query) => runTavilySearch({
      query,
      apiKey,
      client: options.client,
      timeoutMs,
    })));

    const answers: string[] = [];
    const citations: CompanySearchCitation[] = [];
    for (const payload of responses) {
      if (!payload) continue;
      if (payload.answer) answers.push(normalizeEvidenceText(payload.answer));
      for (const result of payload.results ?? []) {
        if (!result?.url) continue;
        try {
          const url = normalizePublicUrl(result.url);
          if (isBlockedHost(new URL(url).hostname)) continue;
          citations.push({ url, title: result.title?.trim() || new URL(url).hostname });
        } catch {
          continue;
        }
      }
    }
    const uniqueCitations = [...new Map(citations.map((citation) => [citation.url, citation])).values()]
      .slice(0, MAX_SEARCH_CITATIONS);
    const report = answers.join("\n\n");
    const latencyMs = Date.now() - startedAt;
    const successfulResponses = responses.filter(
      (payload): payload is TavilySearchResponse => Boolean(payload),
    );
    const successfulCalls = successfulResponses.length;
    const providerCredits = successfulResponses.reduce(
      (sum, payload) => sum + (payload.usage?.credits ?? 2),
      0,
    );

    if (options.telemetry && input.telemetryContext) {
      const completedAt = (options.now ?? (() => new Date()))().toISOString();
      await options.telemetry.reportUsageEvent({
        external_event_id: input.telemetryContext.externalEventId,
        timestamp: completedAt,
        project: "pmm-os",
        module: "competitor-intelligence",
        workflow: "company-profile-scan",
        task: "search-grounded-discovery",
        provider: "tavily",
        model: "tavily-search-advanced",
        environment: process.env.NODE_ENV === "production" ? "production" : "development",
        usage: {
          input_tokens: 0,
          cached_input_tokens: 0,
          output_tokens: 0,
          reasoning_tokens: 0,
          image_units: 0,
          audio_units: 0,
          tool_calls: 0,
          page_count: 0,
          search_count: successfulCalls,
          credit_count: providerCredits,
          browser_minutes: 0,
        },
        latency_ms: latencyMs,
        retry_count: 0,
        status: report && uniqueCitations.length ? "success" : "partial",
        request_id: successfulResponses.find((payload) => payload.requestId)?.requestId,
        trace_id: input.telemetryContext.traceId,
        metadata: {
          scan_id: input.telemetryContext.scanId,
          operation: "search_grounded_discovery",
          timeout_ms: timeoutMs,
          query_count: queries.length,
          successful_query_count: successfulCalls,
          citation_count: uniqueCitations.length,
          provider_credits: providerCredits,
        },
        raw_usage: {
          query_count: queries.length,
          successful_query_count: successfulCalls,
          provider_credits: providerCredits,
        },
      });
    }

    if (!report || !uniqueCitations.length) {
      throw new SearchDiscoveryError(
        "Tavily search returned no usable cited company information.",
        "SEARCH_DISCOVERY_EMPTY",
      );
    }
    const sourceList = uniqueCitations
      .map((citation, index) => `[${index + 1}] ${citation.title} — ${citation.url}`)
      .join("\n");
    return {
      providerId: "tavily",
      modelId: "tavily-search-advanced",
      queries,
      reportText: `${report}\n\nCited sources\n${sourceList}`,
      citations: uniqueCitations,
      requestId: successfulResponses.find((payload) => payload.requestId)?.requestId,
      usage: {
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        webSearchCalls: successfulCalls,
      },
    };
  };
}
