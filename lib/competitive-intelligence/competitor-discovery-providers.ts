import type { UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { acquirePublicDocument, type FetchLike } from "./collection";
import {
  CI_COMPETITOR_DISCOVERY_MAX_QUERIES,
  REVIEW_SITE_DOMAINS,
  type CiDiscoveryQuery,
  type CiDiscoverySearchItem,
  type CiDiscoverySearchProvider,
} from "./competitor-discovery";
import type { CompanySearchDiscoverer } from "./search-discovery";
import { runTavilySearch } from "./tavily-discovery";

/**
 * Adapters from the existing search paths (tavily-discovery.ts, search-discovery.ts)
 * to the competitor-discovery provider contract. Each adapter enforces the query
 * budget itself and reports one Cost Lab usage event per run.
 */

const TAVILY_RESULTS_PER_QUERY = 8;

function environment() {
  return process.env.NODE_ENV === "production" ? "production" : "development";
}

export function createTavilyDiscoverySearch(options: {
  apiKey: string;
  operationId: string;
  fetcher?: typeof fetch;
  telemetry?: UsageEventTelemetry;
  now?: () => Date;
}): CiDiscoverySearchProvider {
  return {
    id: "tavily",
    async run(queries, budget) {
      const allowed = queries.slice(0, Math.min(budget, CI_COMPETITOR_DISCOVERY_MAX_QUERIES));
      const startedAt = Date.now();
      const batches: Array<{ query: CiDiscoveryQuery; items: CiDiscoverySearchItem[] }> = [];
      let successful = 0;
      let credits = 0;
      let requestId: string | undefined;
      // Sequential on purpose: the run is bounded and a provider failure stops nothing else.
      for (const query of allowed) {
        const payload = await runTavilySearch({
          query: query.query,
          apiKey: options.apiKey,
          fetcher: options.fetcher,
          searchDepth: "basic",
          maxResults: TAVILY_RESULTS_PER_QUERY,
          includeAnswer: false,
          includeDomains: query.includeDomains,
        });
        if (!payload) {
          batches.push({ query, items: [] });
          continue;
        }
        successful += 1;
        credits += payload.usage?.credits ?? 1;
        requestId ??= payload.requestId;
        batches.push({
          query,
          items: (payload.results ?? []).flatMap((result) => result?.url
            ? [{ title: result.title?.trim() ?? "", url: result.url, content: (result.content ?? "").slice(0, 2_000) }]
            : []),
        });
      }
      if (options.telemetry) {
        try {
          await options.telemetry.reportUsageEvent({
            external_event_id: `competitor-discovery:${options.operationId}:tavily`,
            timestamp: (options.now ?? (() => new Date()))().toISOString(),
            project: "pmm-os",
            module: "competitor-intelligence",
            workflow: "competitor-discovery",
            task: "competitor-discovery-search",
            provider: "tavily",
            model: "tavily-search-basic",
            environment: environment(),
            usage: {
              input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_tokens: 0,
              image_units: 0, audio_units: 0, tool_calls: 0, page_count: 0,
              search_count: successful, credit_count: credits, browser_minutes: 0,
            },
            latency_ms: Date.now() - startedAt,
            retry_count: 0,
            status: successful === allowed.length ? "success" : successful ? "partial" : "failed",
            request_id: requestId,
            trace_id: options.operationId,
            metadata: {
              operation: "competitor_discovery",
              operation_id: options.operationId,
              query_count: allowed.length,
              successful_query_count: successful,
              max_queries: CI_COMPETITOR_DISCOVERY_MAX_QUERIES,
              queries: allowed.map((query) => query.query).join(" | "),
            },
            raw_usage: { query_count: allowed.length, successful_query_count: successful, provider_credits: credits },
          });
        } catch {
          // Telemetry never turns a finished discovery into a failure.
        }
      }
      return { batches, queriesRun: allowed.length };
    },
  };
}

/**
 * OpenAI web search: one bounded response (at most 6 search calls) for the whole
 * query set. It needs the own website, which onboarding always has by this step.
 * The discoverer reports its own Cost Lab event through the telemetry context.
 */
export function createOpenAiDiscoverySearch(options: {
  discoverer: CompanySearchDiscoverer;
  companyName: string;
  websiteUrl: string;
  operationId: string;
}): CiDiscoverySearchProvider {
  return {
    id: "openai",
    async run(queries, budget) {
      if (budget <= 0) return { batches: [], queriesRun: 0 };
      const topics = queries.map((query) => query.query.replace(`"${options.companyName}"`, "").trim()
        + (query.includeDomains?.length ? ` site:${query.includeDomains[0]}` : ""));
      try {
        const result = await options.discoverer({
          companyName: options.companyName,
          websiteUrl: options.websiteUrl,
          topics,
          telemetryContext: {
            scanId: options.operationId,
            traceId: options.operationId,
            externalEventId: `competitor-discovery:${options.operationId}:openai`,
          },
        });
        const reviewHost = (url: string) => {
          try {
            const host = new URL(url).hostname.replace(/^www\./, "");
            return REVIEW_SITE_DOMAINS.some((site) => host === site || host.endsWith(`.${site}`));
          } catch {
            return false;
          }
        };
        const comparison = queries.find((query) => query.method === "comparison_search") ?? queries[0];
        const review = queries.find((query) => query.method === "review_site") ?? comparison;
        const citationItems = result.citations.map((citation) => ({ title: citation.title, url: citation.url, content: "" }));
        const reportUrl = result.citations[0]?.url;
        return {
          batches: [
            { query: comparison, items: [
              ...citationItems.filter((item) => !reviewHost(item.url)),
              ...(reportUrl ? [{ title: "", url: reportUrl, content: result.reportText.split("\n\nCited sources")[0] }] : []),
            ] },
            { query: review, items: citationItems.filter((item) => reviewHost(item.url)) },
          ],
          queriesRun: Math.min(CI_COMPETITOR_DISCOVERY_MAX_QUERIES, Math.max(1, result.usage?.webSearchCalls ?? result.queries.length)),
        };
      } catch {
        return { batches: [], queriesRun: 1 };
      }
    },
  };
}

/** Homepage and comparison-page fetch through the bounded collector, never a paid renderer. */
export function createBoundedPageFetcher(fetcher?: FetchLike) {
  return async (url: string) => {
    const document = await acquirePublicDocument(url, { fetcher, renderer: null });
    return { finalUrl: document.finalUrl, html: document.originalContent };
  };
}
