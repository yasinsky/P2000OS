import type { AiReasoningRouter } from "../ai-routing/router";
import type { CiEvent } from "./events";
import type { CiTrend } from "./events-repository";
import { declareReadiness, minAcceptedEvents } from "./readiness";
import { CI_MODULE_ID } from "./types";

/**
 * Trends (PRD B): generated summary statements about one entity's trajectory, each
 * citing at least two accepted events. Gated by readiness so the model is never asked
 * to summarise too little; citations are checked against the supplied ids.
 */

export const CI_TREND_SCHEMA_VERSION = "ci_trends_v1";
export const CI_TREND_POLICY_VERSION = "trends-1.0.0";
export const CI_TREND_MIN_CITATIONS = 2;
export const CI_TREND_LIMITS = { maxTrends: 5, maxEvents: 60 } as const;

export const TREND_READINESS = declareReadiness({
  name: "trends",
  requirements: [
    minAcceptedEvents(3, {
      message: (count) => `At least 3 accepted events are needed before trends can be summarised; ${count} ${count === 1 ? "is" : "are"} accepted. Accept events in the review queue or add them by hand.`,
    }),
  ],
});

export function assessTrendReadiness(acceptedEvents: Array<{ id: string }>, now: Date) {
  return TREND_READINESS.assess({ evidence: [], acceptedEvents, now });
}

export const ciTrendsOutputSchema = {
  type: "object",
  required: ["trends"],
  additionalProperties: false,
  properties: {
    trends: {
      type: "array",
      maxItems: CI_TREND_LIMITS.maxTrends,
      items: {
        type: "object",
        required: ["statement", "confidence", "eventIds"],
        additionalProperties: false,
        properties: {
          statement: { type: "string", minLength: 1, maxLength: 400 },
          confidence: { type: "number", minimum: 0, maximum: 100 },
          eventIds: { type: "array", minItems: CI_TREND_MIN_CITATIONS, maxItems: 12, items: { type: "string", minLength: 1, maxLength: 100 } },
        },
      },
    },
  },
} as const;

export interface TrendRejection { index: number; code: "MALFORMED_TREND" | "TOO_FEW_CITATIONS" | "UNKNOWN_EVENT_ID" | "INVALID_STATEMENT"; message: string }

/** Keeps trends whose statement is usable and that cite at least two distinct supplied event ids. */
export function validateTrends(output: unknown, allowedEventIds: string[]) {
  const allowed = new Set(allowedEventIds);
  const items = output && typeof output === "object" && Array.isArray((output as { trends?: unknown }).trends)
    ? (output as { trends: unknown[] }).trends
    : null;
  const trends: Array<{ statement: string; confidence: number; eventIds: string[] }> = [];
  const rejections: TrendRejection[] = [];
  if (!items) return { trends, rejections: [{ index: -1, code: "MALFORMED_TREND" as const, message: "The output has no trends array." }] };
  items.slice(0, CI_TREND_LIMITS.maxTrends).forEach((raw, index) => {
    const item = raw as Record<string, unknown> | null;
    const statement = typeof item?.statement === "string" ? item.statement.trim().replace(/\s+/g, " ") : "";
    if (!statement || statement.length > 400) return rejections.push({ index, code: "INVALID_STATEMENT", message: "Statement is empty or too long." });
    const ids = Array.isArray(item?.eventIds) ? [...new Set(item.eventIds.filter((id): id is string => typeof id === "string"))] : [];
    const unknown = ids.filter((id) => !allowed.has(id));
    if (unknown.length) return rejections.push({ index, code: "UNKNOWN_EVENT_ID", message: `Cites events that were not supplied: ${unknown.join(", ")}.` });
    if (ids.length < CI_TREND_MIN_CITATIONS) return rejections.push({ index, code: "TOO_FEW_CITATIONS", message: `Cites ${ids.length} event${ids.length === 1 ? "" : "s"}; at least ${CI_TREND_MIN_CITATIONS} are required.` });
    trends.push({ statement, confidence: Math.round(Math.min(100, Math.max(0, Number(item?.confidence) || 0))), eventIds: ids });
  });
  return { trends, rejections };
}

export type TrendSynthesisResult =
  | { status: "insufficient"; missing: string[]; trends: []; rejections: [] }
  | { status: "proposed" | "none"; trends: Array<Omit<CiTrend, "companyName">>; rejections: TrendRejection[]; taskId: string; providerId: string | null; modelId: string | null }
  | { status: "unresolved"; trends: []; rejections: TrendRejection[]; reason: string; safeErrorCode: string; taskId: string };

export async function synthesizeTrends(input: {
  company: { id: string; name: string };
  acceptedEvents: CiEvent[];
  operationId: string;
  router?: AiReasoningRouter;
  now: () => Date;
  id: () => string;
}): Promise<TrendSynthesisResult> {
  const readiness = assessTrendReadiness(input.acceptedEvents, input.now());
  if (readiness.status !== "ready") return { status: "insufficient", missing: readiness.missing, trends: [], rejections: [] };
  const events = [...input.acceptedEvents].sort((a, b) => a.eventDate.localeCompare(b.eventDate)).slice(-CI_TREND_LIMITS.maxEvents);
  const taskId = input.id();
  let result;
  try {
    const router = input.router ?? (await import("../ai-routing/service").then((module) => module.getServerAiRouter()))!;
    result = await router.execute<Record<string, unknown>, { trends: unknown[] }>({
      taskId,
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId: `ci-trend-synthesis-${input.operationId}`,
      taskKind: "research_synthesis",
      input: {
        entity: input.company.name,
        events: events.map((event) => ({
          eventId: event.id,
          date: event.datePrecision === "month" ? event.eventDate.slice(0, 7) : event.eventDate,
          type: event.eventType,
          description: event.description,
          context: event.context,
        })),
      },
      instructions: [
        "Summarise how the named entity evolved, using only the supplied accepted events.",
        `Return at most ${CI_TREND_LIMITS.maxTrends} trend statements. Each states a trajectory over time (what shifted, from what to what) in one or two plain sentences.`,
        `Each trend must cite at least ${CI_TREND_MIN_CITATIONS} eventIds exactly as supplied. Do not cite anything else and do not add facts that are not in the events.`,
        "Return an empty trends array when the events show no clear trajectory. Confidence uses the 0-to-100 scale.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema: ciTrendsOutputSchema,
      qualityTier: "high",
      expectedOutputTokens: 1_200,
      latencyPreference: "background",
      dataSensitivity: "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.06,
      maxLatencyMs: 120_000,
      validation: { schema: ciTrendsOutputSchema, requiredFields: ["trends"] },
      metadata: { company_id: input.company.id, operation_id: input.operationId, schema_version: CI_TREND_SCHEMA_VERSION, policy_version: CI_TREND_POLICY_VERSION },
    });
  } catch {
    return { status: "unresolved", trends: [], rejections: [], reason: "The AI Reasoning Router could not run the trend task.", safeErrorCode: "TREND_ROUTING_FAILED", taskId };
  }
  if (result.status !== "completed" && result.status !== "completed_with_warnings") {
    return { status: "unresolved", trends: [], rejections: [], reason: result.unresolvedReason ?? "No eligible AI model could summarise trends.", safeErrorCode: result.failureCode ?? "TREND_SYNTHESIS_UNRESOLVED", taskId: result.taskId ?? taskId };
  }
  const { trends, rejections } = validateTrends(result.output, events.map((event) => event.id));
  const createdAt = input.now().toISOString();
  return {
    status: trends.length ? "proposed" : "none",
    trends: trends.map((trend) => ({
      id: input.id(),
      companyId: input.company.id,
      statement: trend.statement,
      confidence: trend.confidence,
      state: "proposed" as const,
      policyVersion: CI_TREND_POLICY_VERSION,
      operationId: input.operationId,
      taskId: result.taskId ?? taskId,
      rejectionReason: null,
      createdAt,
      reviewedAt: null,
      citations: trend.eventIds.map((eventId) => ({ eventId, signalId: null })),
    })),
    rejections,
    taskId: result.taskId ?? taskId,
    providerId: result.selectedProviderId ?? null,
    modelId: result.selectedModelId ?? null,
  };
}
