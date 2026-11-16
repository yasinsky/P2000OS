import type { AiReasoningRouter } from "../ai-routing/router";
import type {
  CiCompetitorDiscoveryDependencies,
  CiOwnProductProfile,
  CiRankedCompetitor,
} from "./competitor-discovery";
import { CI_MODULE_ID } from "./types";

/**
 * The two reasoning steps of competitor discovery, as structured router tasks.
 * 1. Profile: what the own product is, who it is for, and how people search for its category.
 * 2. Rank: which of the companies the searches found compete directly, and why.
 * Both are optional. Without an eligible model discovery falls back to the site's own
 * tagline for queries and to corroboration for ranking; nothing is invented.
 */

export const CI_COMPETITOR_PROFILE_SCHEMA_VERSION = "ci_competitor_profile_v1";
export const CI_COMPETITOR_RANKING_SCHEMA_VERSION = "ci_competitor_ranking_v1";

export const ciOwnProductProfileSchema = {
  type: "object",
  required: ["category", "summary", "audience", "searchPhrases", "knownCompetitors"],
  additionalProperties: false,
  properties: {
    category: { type: "string", minLength: 2, maxLength: 80 },
    summary: { type: "string", minLength: 2, maxLength: 300 },
    audience: { type: ["string", "null"], maxLength: 200 },
    searchPhrases: { type: "array", minItems: 1, maxItems: 3, items: { type: "string", minLength: 3, maxLength: 60 } },
    knownCompetitors: {
      type: "array",
      maxItems: 10,
      items: {
        type: "object",
        required: ["name", "domain", "reason"],
        additionalProperties: false,
        properties: {
          name: { type: "string", minLength: 2, maxLength: 80 },
          domain: { type: ["string", "null"], maxLength: 120 },
          reason: { type: "string", minLength: 1, maxLength: 200 },
        },
      },
    },
  },
} as const;

export const ciCompetitorRankingSchema = {
  type: "object",
  required: ["competitors"],
  additionalProperties: false,
  properties: {
    competitors: {
      type: "array",
      maxItems: 25,
      items: {
        type: "object",
        required: ["name", "domain", "relevance", "reason", "evidenceUrls"],
        additionalProperties: false,
        properties: {
          name: { type: "string", minLength: 2, maxLength: 80 },
          domain: { type: ["string", "null"], maxLength: 120 },
          relevance: { type: "number", minimum: 0, maximum: 100 },
          reason: { type: "string", minLength: 1, maxLength: 240 },
          evidenceUrls: { type: "array", maxItems: 3, items: { type: "string", maxLength: 500 } },
        },
      },
    },
  },
} as const;

type RouterSource = AiReasoningRouter | (() => Promise<AiReasoningRouter | null | undefined>);

async function routerOf(source: RouterSource) {
  return typeof source === "function" ? await source() : source;
}

function completed<T>(result: { status: string; output?: T }) {
  return result.status === "completed" || result.status === "completed_with_warnings" ? result.output ?? null : null;
}

export function createCompetitorDiscoveryAi(options: {
  router: RouterSource;
  operationId: string;
  id?: () => string;
}): Pick<CiCompetitorDiscoveryDependencies, "profile" | "rank"> {
  const id = options.id ?? (() => crypto.randomUUID());
  const common = {
    projectId: "pmm-os",
    moduleId: CI_MODULE_ID,
    workflowId: `ci-competitor-discovery-${options.operationId}`,
    outputFormat: "structured" as const,
    qualityTier: "standard" as const,
    latencyPreference: "interactive" as const,
    // Public pages and public search results only.
    dataSensitivity: "public" as const,
    requiresJsonSchema: true,
    maxLatencyMs: 90_000,
  };
  return {
    async profile(input) {
      const router = await routerOf(options.router);
      if (!router) return null;
      const result = await router.execute<Record<string, unknown>, Omit<CiOwnProductProfile, "source">>({
        ...common,
        taskId: id(),
        taskKind: "classification",
        input: {
          company: { name: input.name, website: input.websiteUrl, knownDescription: input.description },
          homepage: input.site ? { title: input.site.title, description: input.site.description, keywords: input.site.keywords, headings: input.site.headings, opening: input.site.body.slice(0, 1_800) } : null,
          competitorsNamedByTheUser: input.seeds,
        },
        instructions: [
          "Describe the product this company sells, using its own homepage text first and your general knowledge only to fill gaps.",
          "category: the product category in two to five plain words, the way a buyer would name it (for example \"online video editor\", \"contract management software\"). Never the brand name.",
          "summary: one sentence on what the product does. audience: who it is for, or null when the homepage does not say.",
          "searchPhrases: one to three category-level phrases a buyer would type into a search engine to find products like this one. No brand names, no years, lower case.",
          "knownCompetitors: up to ten well-known products that a buyer would realistically compare with this one because they do the same job for the same audience. Include category leaders even when they are much larger. Use the competitors the user named as a strong signal for the category. Give the official domain when you are certain of it, otherwise null. Never include review sites, marketplaces, agencies, or tools that only share a keyword.",
          "If the homepage text is missing or says nothing about the product, base the answer on the company name and domain and keep knownCompetitors empty unless you recognise the company.",
        ].join(" "),
        outputSchema: ciOwnProductProfileSchema,
        expectedOutputTokens: 1_500,
        maxCostUsd: 0.03,
        validation: { schema: ciOwnProductProfileSchema, requiredFields: ["category", "searchPhrases"] },
        metadata: { operation_id: options.operationId, schema_version: CI_COMPETITOR_PROFILE_SCHEMA_VERSION, step: "profile" },
      });
      const output = completed(result);
      if (!output) return null;
      return {
        category: output.category?.trim() || null,
        summary: output.summary?.trim() || null,
        audience: output.audience?.trim() || null,
        searchPhrases: (output.searchPhrases ?? []).map((phrase) => phrase.trim().toLowerCase()).filter(Boolean).slice(0, 3),
        knownCompetitors: (output.knownCompetitors ?? []).slice(0, 10).map((item) => ({ name: item.name.trim(), domain: item.domain?.trim() || null, reason: item.reason.trim() })),
        source: "ai",
      };
    },
    async rank(input) {
      const router = await routerOf(options.router);
      if (!router) return null;
      const result = await router.execute<Record<string, unknown>, { competitors: CiRankedCompetitor[] }>({
        ...common,
        taskId: id(),
        taskKind: "ranking",
        input: {
          ownProduct: { name: input.own.name, domain: input.own.domain, category: input.profile.category, summary: input.profile.summary, audience: input.profile.audience },
          candidates: input.candidates,
          searchResults: input.results,
          userFeedback: {
            dismissedAsNotCompetitors: input.feedback.dismissed.map((item) => item.name),
            acceptedAsCompetitors: input.feedback.accepted.map((item) => item.name),
            competitorsNamedByTheUser: input.feedback.seeds,
          },
        },
        instructions: [
          "Decide which companies compete directly with ownProduct: a buyer choosing ownProduct would realistically consider them instead, because they do the same job for a similar audience.",
          "Score every company in candidates, and add companies that the searchResults clearly list as products in the same category even when they are missing from candidates. Never return ownProduct itself.",
          "relevance uses 0 to 100: 85 and above for a direct competitor in the same category; 60 to 84 for a strong partial overlap or a larger suite that includes the same capability; 40 to 59 for an adjacent tool; below 40 for anything that only shares a keyword, is a review site, publisher, agency, marketplace, infrastructure provider, or is unrelated.",
          "Treat userFeedback as direction. Companies the user dismissed are not competitors: score companies of the same kind as the dismissed ones low. Companies the user accepted or named define the category: score companies of that kind high.",
          "reason is one plain sentence a product marketer can verify. domain is the company's official website host when you are certain, otherwise null.",
          "evidenceUrls lists up to three URLs copied exactly from searchResults that mention the company; leave it empty when none does.",
          "Return at most 25 companies, most relevant first.",
        ].join(" "),
        outputSchema: ciCompetitorRankingSchema,
        expectedOutputTokens: 3_500,
        maxCostUsd: 0.05,
        validation: { schema: ciCompetitorRankingSchema, requiredFields: ["competitors"] },
        metadata: { operation_id: options.operationId, schema_version: CI_COMPETITOR_RANKING_SCHEMA_VERSION, step: "rank" },
      });
      const output = completed(result);
      return output?.competitors ?? null;
    },
  };
}
