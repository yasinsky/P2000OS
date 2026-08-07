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

interface TavilySearchResult {
  title?: string;
  url?: string;
  content?: string;
}

interface TavilySearchResponse {
  answer?: string;
  results?: TavilySearchResult[];
  request_id?: string;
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
  fetcher?: typeof fetch;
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
    const fetcher = options.fetcher ?? fetch;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TAVILY_TIMEOUT_MS;
    const startedAt = Date.now();

    const responses = await Promise.all(queries.map(async (query) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetcher("https://api.tavily.com/search", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            query,
            search_depth: "advanced",
            max_results: TAVILY_MAX_RESULTS_PER_QUERY,
            include_answer: "advanced",
          }),
        });
        if (!response.ok) return null;
        return await response.json() as TavilySearchResponse;
      } catch {
        return null;
      } finally {
        clearTimeout(timeout);
      }
    }));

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
    const successfulCalls = responses.filter(Boolean).length;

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
          credit_count: successfulCalls * 2,
          browser_minutes: 0,
        },
        latency_ms: latencyMs,
        retry_count: 0,
        status: report && uniqueCitations.length ? "success" : "partial",
        request_id: responses.find((payload) => payload?.request_id)?.request_id,
        trace_id: input.telemetryContext.traceId,
        metadata: {
          scan_id: input.telemetryContext.scanId,
          operation: "search_grounded_discovery",
          timeout_ms: timeoutMs,
          query_count: queries.length,
          successful_query_count: successfulCalls,
          citation_count: uniqueCitations.length,
        },
        raw_usage: { query_count: queries.length, successful_query_count: successfulCalls },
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
      requestId: responses.find((payload) => payload?.request_id)?.request_id,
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
