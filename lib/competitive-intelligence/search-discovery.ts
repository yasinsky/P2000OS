import { normalizeEvidenceText } from "./content";
import { normalizePublicUrl } from "./validation";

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
    modelId,
    queries,
    reportText: `${report}\n\nCited sources\n${sourceList}`,
    citations: unique,
  };
}

export const discoverCompanyProfileWithWebSearch: CompanySearchDiscoverer =
  async (input) => {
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
    const queries = [
      `"${input.companyName}" company overview products legal entities`,
      `site:${hostname} about platform products`,
      `"${input.companyName}" annual report subsidiaries`,
      `"${input.companyName}" company profile site:sec.gov`,
    ];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    let response: Response;
    try {
      const baseUrl = process.env.OPENAI_BASE_URL?.trim() ||
        "https://api.openai.com/v1";
      response = await fetch(`${baseUrl.replace(/\/+$/, "")}/responses`, {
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
            "Focus on company overview, products, legal entities, and official product or social URLs.",
            "Clearly label uncertainty and conflicting claims.",
          ].join(" "),
          input: [
            `Company: ${input.companyName}`,
            `Configured website: ${input.websiteUrl}`,
            "Queries:",
            ...queries.map((query) => `- ${query}`),
          ].join("\n"),
        }),
      });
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
    if (!response.ok) {
      throw new SearchDiscoveryError(
        "The web-search provider could not complete discovery.",
        response.status === 429
          ? "SEARCH_DISCOVERY_RATE_LIMITED"
          : "SEARCH_DISCOVERY_PROVIDER_ERROR",
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new SearchDiscoveryError(
        "The web-search provider returned an invalid response.",
        "SEARCH_DISCOVERY_INVALID_RESPONSE",
      );
    }
    return parseSearchDiscoveryResponse(payload, modelId, queries);
  };
