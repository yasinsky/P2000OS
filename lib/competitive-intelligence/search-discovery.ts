import { normalizeEvidenceText } from "./content";
import { normalizePublicUrl } from "./validation";
import type { UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";

const SEARCH_TIMEOUT_MS = 35_000;
const MAX_CITATIONS = 12;
const BLOCKED_SEARCH_DOMAINS = [
  "reddit.com",
  "quora.com",
  "wikipedia.org",
] as const;

export interface CompanySearchDiscoveryInput {
  companyName: string;
  websiteUrl: string;
  topics?: string[];
  telemetryContext?: {
    scanId: string;
    traceId: string;
    externalEventId: string;
  };
}

export interface CompanySearchCitation {
  url: string;
  title: string;
}

export interface CompanySearchDiscoveryResult {
  providerId: "openai";
  modelId: string;
  queries: string[];
  reportText: string;
  citations: CompanySearchCitation[];
  requestId?: string;
  usage?: CompanySearchUsage;
}

export interface CompanySearchUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  webSearchCalls: number;
}

export type CompanySearchDiscoverer = (
  input: CompanySearchDiscoveryInput,
) => Promise<CompanySearchDiscoveryResult>;

export class SearchDiscoveryError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "SearchDiscoveryError";
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? value as Record<string, unknown>
    : null;
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : null;
}

function nonNegativeInteger(value: unknown) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export function parseSearchDiscoveryUsage(payload: unknown): CompanySearchUsage {
  const body = record(payload);
  const usage = record(body?.usage);
  const inputDetails = record(usage?.input_tokens_details);
  const outputDetails = record(usage?.output_tokens_details);
  const cachedInputTokens = nonNegativeInteger(inputDetails?.cached_tokens);
  const totalInputTokens = nonNegativeInteger(usage?.input_tokens);
  const output = Array.isArray(body?.output) ? body.output : [];
  return {
    inputTokens: Math.max(0, totalInputTokens - cachedInputTokens),
    cachedInputTokens,
    outputTokens: nonNegativeInteger(usage?.output_tokens),
    reasoningTokens: nonNegativeInteger(outputDetails?.reasoning_tokens),
    webSearchCalls: output.filter(
      (item) => record(item)?.type === "web_search_call",
    ).length,
  };
}

function citationFrom(value: unknown): CompanySearchCitation | null {
  const item = record(value);
  if (!item) return null;
  const nested = record(item.url_citation);
  const urlValue = stringValue(nested?.url) ?? stringValue(item.url);
  if (!urlValue) return null;
  try {
    const url = normalizePublicUrl(urlValue);
    return {
      url,
      title:
        stringValue(nested?.title) ??
        stringValue(item.title) ??
        new URL(url).hostname,
    };
  } catch {
    return null;
  }
}

export function parseSearchDiscoveryResponse(
  payload: unknown,
  modelId: string,
  queries: string[],
  requestId?: string,
): CompanySearchDiscoveryResult {
  const body = record(payload);
  const output = Array.isArray(body?.output) ? body.output : [];
  const textParts: string[] = [];
  const citations: CompanySearchCitation[] = [];
  for (const rawItem of output) {
    const item = record(rawItem);
    if (!item) continue;
    if (item.type === "message" && Array.isArray(item.content)) {
      for (const rawContent of item.content) {
        const content = record(rawContent);
        if (!content || content.type !== "output_text") continue;
        const text = stringValue(content.text);
        if (text) textParts.push(text);
        if (Array.isArray(content.annotations)) {
          for (const annotation of content.annotations) {
            const citation = citationFrom(annotation);
            if (citation) citations.push(citation);
          }
        }
      }
    }
    if (item.type === "web_search_call") {
      const action = record(item.action);
      const sources = Array.isArray(action?.sources) ? action.sources : [];
      for (const source of sources) {
        const citation = citationFrom(source);
        if (citation) citations.push(citation);
      }
    }
  }
  const report = normalizeEvidenceText(textParts.join("\n\n"));
  const unique = [...new Map(citations.map((citation) => [
    citation.url,
    citation,
  ])).values()].slice(0, MAX_CITATIONS);
  if (!report || !unique.length) {
    throw new SearchDiscoveryError(
      "Web search returned no usable cited company information.",
      "SEARCH_DISCOVERY_EMPTY",
    );
  }
  const sourceList = unique
    .map((citation, index) => `[${index + 1}] ${citation.title} — ${citation.url}`)
    .join("\n");
  return {
    providerId: "openai",
    modelId: stringValue(body?.model) ?? modelId,
    queries,
    reportText: `${report}\n\nCited sources\n${sourceList}`,
    citations: unique,
    requestId: requestId ?? stringValue(body?.id) ?? undefined,
    usage: parseSearchDiscoveryUsage(payload),
  };
}

export function createCompanyProfileWebSearchDiscoverer(options: {
  fetcher?: typeof fetch;
  telemetry?: UsageEventTelemetry;
  now?: () => Date;
} = {}): CompanySearchDiscoverer {
  return async (input) => {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      throw new SearchDiscoveryError(
        "OpenAI web search is not configured.",
        "SEARCH_DISCOVERY_NOT_CONFIGURED",
      );
    }
    const modelId =
      process.env.OPENAI_SEARCH_MODEL?.trim() ||
      process.env.OPENAI_MODEL?.trim() ||
      "gpt-5-mini";
    const hostname = new URL(normalizePublicUrl(input.websiteUrl)).hostname;
    const requestedTopics = (input.topics ?? [])
      .map((topic) => topic.trim())
      .filter(Boolean)
      .slice(0, 6);
    const queries = requestedTopics.length ? [
      ...requestedTopics.map((topic) =>
        `"${input.companyName}" ${topic}`
      ),
      `site:${hostname} ${requestedTopics.join(" OR ")}`,
    ].slice(0, 6) : [
      `"${input.companyName}" company overview products legal entities`,
      `site:${hostname} about platform products`,
      `"${input.companyName}" annual report subsidiaries`,
      `"${input.companyName}" company profile site:sec.gov`,
    ];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    const startedAt = Date.now();
    let response: Response;
    try {
      const baseUrl = process.env.OPENAI_BASE_URL?.trim() ||
        "https://api.openai.com/v1";
      response = await (options.fetcher ?? fetch)(
        `${baseUrl.replace(/\/+$/, "")}/responses`,
        {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelId,
          tools: [{
            type: "web_search",
            filters: { blocked_domains: BLOCKED_SEARCH_DOMAINS },
          }],
          tool_choice: "required",
          include: ["web_search_call.action.sources"],
          max_output_tokens: 3_000,
          store: false,
          instructions: [
            "Perform bounded company-profile discovery using only the supplied queries.",
            "Prefer the company's official site, filings, regulators, official registries, and reputable business sources.",
            "Do not use web archives, social discussions, or low-quality profile aggregators.",
            "Report only claims supported by visible URL citations.",
            requestedTopics.length
              ? `Focus on these requested research topics: ${requestedTopics.join(", ")}.`
              : "Focus on company overview, products, legal entities, and official product or social URLs.",
            "Prefer current official pricing, product, newsroom, filing, regulator, G2, Capterra, Gartner Peer Insights, Crunchbase, and Companies House pages when relevant.",
            "Clearly label uncertainty and conflicting claims.",
          ].join(" "),
          input: [
            `Company: ${input.companyName}`,
            `Configured website: ${input.websiteUrl}`,
            requestedTopics.length
              ? `Requested topics: ${requestedTopics.join(", ")}`
              : "Requested topics: general company profile",
            "Queries:",
            ...queries.map((query) => `- ${query}`),
          ].join("\n"),
        }),
        },
      );
    } catch (error) {
      throw new SearchDiscoveryError(
        error instanceof Error && error.name === "AbortError"
          ? "Web search timed out."
          : "Web search could not be reached.",
        error instanceof Error && error.name === "AbortError"
          ? "SEARCH_DISCOVERY_TIMEOUT"
          : "SEARCH_DISCOVERY_UNAVAILABLE",
      );
    } finally {
      clearTimeout(timeout);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (response.ok) {
        throw new SearchDiscoveryError(
          "The web-search provider returned an invalid response.",
          "SEARCH_DISCOVERY_INVALID_RESPONSE",
        );
      }
    }
    if (!response.ok) {
      throw new SearchDiscoveryError(
        "The web-search provider could not complete discovery.",
        response.status === 429
          ? "SEARCH_DISCOVERY_RATE_LIMITED"
          : "SEARCH_DISCOVERY_PROVIDER_ERROR",
      );
    }
    const requestId =
      response.headers.get("x-request-id") ??
      stringValue(record(payload)?.id) ??
      undefined;
    const usage = parseSearchDiscoveryUsage(payload);
    const actualModel =
      stringValue(record(payload)?.model) ?? modelId;
    let parsed: CompanySearchDiscoveryResult;
    let parseError: unknown;
    try {
      parsed = parseSearchDiscoveryResponse(
        payload,
        actualModel,
        queries,
        requestId,
      );
    } catch (error) {
      parseError = error;
      parsed = {
        providerId: "openai",
        modelId: actualModel,
        queries,
        reportText: "",
        citations: [],
        requestId,
        usage,
      };
    }
    const telemetryContext = input.telemetryContext;
    if (options.telemetry && telemetryContext) {
      const completedAt = (options.now ?? (() => new Date()))().toISOString();
      await options.telemetry.reportUsageEvent({
        external_event_id: telemetryContext.externalEventId,
        timestamp: completedAt,
        project: "pmm-os",
        module: "competitor-intelligence",
        workflow: "company-profile-scan",
        task: "search-grounded-discovery",
        provider: "openai",
        model: actualModel,
        environment:
          process.env.NODE_ENV === "production" ? "production" : "development",
        usage: {
          input_tokens: usage.inputTokens,
          cached_input_tokens: usage.cachedInputTokens,
          output_tokens: usage.outputTokens,
          reasoning_tokens: usage.reasoningTokens,
          image_units: 0,
          audio_units: 0,
          tool_calls: 0,
          page_count: 0,
          search_count: usage.webSearchCalls,
          credit_count: 0,
          browser_minutes: 0,
        },
        latency_ms: Date.now() - startedAt,
        retry_count: 0,
        status: parseError ? "partial" : "success",
        request_id: requestId,
        trace_id: telemetryContext.traceId,
        metadata: {
          scan_id: telemetryContext.scanId,
          operation: "search_grounded_discovery",
          validation_outcome: parseError ? "failed" : "passed",
          validation_category:
            parseError instanceof SearchDiscoveryError
              ? parseError.code
              : parseError
                ? "SEARCH_DISCOVERY_VALIDATION_FAILED"
                : null,
        },
        raw_usage: {
          input_tokens: usage.inputTokens,
          cached_input_tokens: usage.cachedInputTokens,
          output_tokens: usage.outputTokens,
          reasoning_tokens: usage.reasoningTokens,
          web_search_calls: usage.webSearchCalls,
        },
      });
    }
    if (parseError) throw parseError;
    return parsed;
  };
}

export const discoverCompanyProfileWithWebSearch =
  createCompanyProfileWebSearchDiscoverer();
