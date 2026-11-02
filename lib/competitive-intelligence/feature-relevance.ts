import type { AiReasoningRouter } from "../ai-routing/router";
import { CI_MODULE_ID } from "./types";

/**
 * Which of a competitor's product items matter is your business's call. AI suggests direct,
 * background or noise against your own product items; a person's choice is never overwritten.
 */

export const CI_RELEVANCE_LEVELS = ["direct", "background", "noise"] as const;
export type CiRelevance = (typeof CI_RELEVANCE_LEVELS)[number];
export const CI_RELEVANCE_BATCH = 30;
const MAX_COST_USD = 0.03;

const outputSchema = {
  type: "object",
  required: ["results"],
  additionalProperties: false,
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "relevance"],
        additionalProperties: false,
        properties: { id: { type: "string" }, relevance: { type: "string", enum: [...CI_RELEVANCE_LEVELS] } },
      },
    },
  },
} as const;

export function isRelevance(value: unknown): value is CiRelevance {
  return typeof value === "string" && (CI_RELEVANCE_LEVELS as readonly string[]).includes(value);
}

export function validRelevanceResults(output: unknown, ids: ReadonlySet<string>) {
  const results = (output as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap((item: { id?: unknown; relevance?: unknown }) =>
    typeof item?.id === "string" && ids.has(item.id) && isRelevance(item.relevance) ? [{ id: item.id, relevance: item.relevance }] : []);
}

export async function suggestRelevance(input: {
  router: AiReasoningRouter;
  competitor: string;
  ownProduct: string[];
  items: Array<{ id: string; statement: string }>;
  companyId?: string;
  /** Only "public" may reach the free tier, so anything drawn from an email or upload must say "internal". */
  dataSensitivity: "public" | "internal";
  id?: () => string;
}) {
  const newId = input.id ?? (() => crypto.randomUUID());
  const items = input.items.slice(0, CI_RELEVANCE_BATCH);
  const result = await input.router.execute<Record<string, unknown>, { results: unknown[] }>({
    taskId: newId(),
    projectId: "pmm-os",
    moduleId: CI_MODULE_ID,
    workflowId: `ci-feature-relevance-${newId()}`,
    taskKind: "classification",
    input: { competitor: input.competitor, ourProduct: input.ownProduct.slice(0, 30), competitorItems: items },
    instructions: [
      "Label each competitor product item for a product marketing team, comparing it with our product.",
      "direct: it competes with something we offer or sell against. background: same market, useful context, no direct overlap. noise: unrelated to our market.",
      "Use only the supplied text. Return one result per supplied id. Concise structured output only.",
    ].join(" "),
    outputFormat: "structured",
    outputSchema,
    qualityTier: "economy",
    latencyPreference: "background",
    dataSensitivity: input.dataSensitivity,
    expectedOutputTokens: 40 * items.length + 4_500,
    requiresJsonSchema: true,
    maxCostUsd: MAX_COST_USD,
    maxLatencyMs: 120_000,
    // The free tier has low limits, so a refused call falls through to the next model.
    retryPolicyOverride: { maxTotalAttempts: 2, maxDistinctModels: 2, allowFallbackModel: true },
    metadata: { company_id: input.companyId },
  });
  if (result.status !== "completed" && result.status !== "completed_with_warnings") return [];
  return validRelevanceResults(result.output, new Set(items.map((item) => item.id)));
}
