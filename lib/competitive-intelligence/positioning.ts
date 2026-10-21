import type { AiReasoningRouter } from "../ai-routing/router";
import { AXIS_CANDIDATE_READINESS } from "./readiness";
import type { StoredSignal } from "./signals-repository";
import { CI_EVIDENCE_LIBRARY_TAXONOMY, CI_MODULE_ID } from "./types";

/**
 * Positioning axes from signals (framework D3). Candidate axes are suggested by a
 * deterministic rule over accepted signals; positions are proposed by a model from one
 * company's own accepted signals, validated against the supplied ids, and never become a
 * placement until a person accepts. Price is not an axis. Nothing here reads storage.
 */

export const CI_POSITIONING_SCHEMA_VERSION = "ci_positioning_scores_v1";
export const CI_POSITIONING_POLICY_VERSION = "positioning-1.0.0";
export const CI_POSITIONING_RUBRIC_VERSION = "positioning-rubric-1.0.0";

/** D4: a company needs this many eligible signals before it is scored on any axis. */
export const CI_POSITIONING_MIN_SIGNALS = 3;
/** Candidate axes: signals on the topic a company needs before it counts as having a position. */
export const CI_POSITIONING_MIN_TOPIC_SIGNALS = 2;
/** D1: highest minus lowest per-company share of signals on the topic. */
export const CI_AXIS_SPREAD_THRESHOLD = 0.25;
export const CI_AXIS_MIN_COMPANIES = 3;
export const CI_POSITIONING_MAX_SIGNALS_PER_COMPANY = 60;
export const CI_POSITIONING_MIN_CITATIONS = 2;

export interface PositioningAxisDef {
  slug: string;
  label: string;
  lowLabel: string;
  highLabel: string;
  rubric: string;
  kind: "default" | "candidate";
  optional: boolean;
  rubricVersion: string;
}

export const CANDIDATE_AXIS_PREFIX = "topic:";

/** Pricing is out of scope for positioning axes, so it is never offered as a topic axis. */
const EXCLUDED_TOPICS = new Set(["pricing"]);

/** D3: self-descriptions and third-party experience feed scoring; facts and opinions do not. */
export function isScoringSignal(signal: Pick<StoredSignal, "claimType">) {
  return signal.claimType === 2 || signal.claimType === 3;
}

export interface AxisCandidate {
  def: PositioningAxisDef;
  topic: string;
  companyCount: number;
  signalCount: number;
  minSignals: number;
  maxSignals: number;
  spread: number;
}

export interface AxisCandidateResult {
  status: "ready" | "insufficient";
  missing: string[];
  candidates: AxisCandidate[];
}

const hasTopic = (signal: StoredSignal, topic: string) =>
  signal.relations.some((relation) => relation.relationType === "taxonomy_term" && relation.value === topic);

/**
 * Topics where at least three companies each have two or more accepted signals and the
 * per-company share of signals on the topic differs by at least the spread threshold.
 */
export function suggestAxisCandidates(signals: StoredSignal[], now: Date): AxisCandidateResult {
  const readiness = AXIS_CANDIDATE_READINESS.assess({
    evidence: [],
    acceptedSignals: signals.map((signal) => ({ id: signal.id, claimType: signal.claimType, companyId: signal.companyId })),
    now,
  });
  if (readiness.status !== "ready") return { status: "insufficient", missing: readiness.missing, candidates: [] };
  const totals = new Map<string, number>();
  for (const signal of signals) totals.set(signal.companyId, (totals.get(signal.companyId) ?? 0) + 1);
  const candidates: AxisCandidate[] = [];
  for (const [topic, label] of CI_EVIDENCE_LIBRARY_TAXONOMY) {
    if (EXCLUDED_TOPICS.has(topic)) continue;
    const counts = new Map<string, number>();
    for (const signal of signals) if (hasTopic(signal, topic)) counts.set(signal.companyId, (counts.get(signal.companyId) ?? 0) + 1);
    const qualifying = [...counts.values()].filter((count) => count >= CI_POSITIONING_MIN_TOPIC_SIGNALS);
    if (qualifying.length < CI_AXIS_MIN_COMPANIES) continue;
    const shares = [...totals.entries()].map(([companyId, total]) => (counts.get(companyId) ?? 0) / total);
    const spread = Math.max(...shares) - Math.min(...shares);
    if (spread < CI_AXIS_SPREAD_THRESHOLD) continue;
    candidates.push({
      def: {
        slug: `${CANDIDATE_AXIS_PREFIX}${topic}`,
        label: `Emphasis on ${label.toLowerCase()}`,
        lowLabel: "Barely mentioned",
        highLabel: "Central to their message",
        rubric: `0 = the topic "${label}" is not part of how they present themselves; 50 = it is one of several themes; 100 = it is the main theme of their message and evidence.`,
        kind: "candidate",
        optional: false,
        rubricVersion: CI_POSITIONING_RUBRIC_VERSION,
      },
      topic,
      companyCount: qualifying.length,
      signalCount: [...counts.values()].reduce((sum, count) => sum + count, 0),
      minSignals: Math.min(...qualifying),
      maxSignals: Math.max(...qualifying),
      spread: Math.round(spread * 100) / 100,
    });
  }
  return { status: "ready", missing: [], candidates: candidates.sort((a, b) => b.spread - a.spread || a.def.slug.localeCompare(b.def.slug)) };
}

export interface CompanyEligibility {
  eligible: StoredSignal[];
  /** Axes this company can be scored on, with the reason for each that it cannot. */
  axes: Array<{ slug: string; scorable: boolean; reason: string | null }>;
}

/** D4: at least three eligible signals overall; topic axes also need two on that topic. */
export function assessCompany(signals: StoredSignal[], axes: PositioningAxisDef[]): CompanyEligibility {
  const eligible = signals.filter(isScoringSignal);
  return {
    eligible,
    axes: axes.map((axis) => {
      if (eligible.length < CI_POSITIONING_MIN_SIGNALS) {
        return { slug: axis.slug, scorable: false, reason: `${eligible.length} of ${CI_POSITIONING_MIN_SIGNALS} accepted signals (self-description or third-party) needed.` };
      }
      if (axis.slug.startsWith(CANDIDATE_AXIS_PREFIX)) {
        const topic = axis.slug.slice(CANDIDATE_AXIS_PREFIX.length);
        const onTopic = eligible.filter((signal) => hasTopic(signal, topic)).length;
        if (onTopic < CI_POSITIONING_MIN_TOPIC_SIGNALS) return { slug: axis.slug, scorable: false, reason: `${onTopic} of ${CI_POSITIONING_MIN_TOPIC_SIGNALS} signals on this topic needed.` };
      }
      return { slug: axis.slug, scorable: true, reason: null };
    }),
  };
}

/** FNV-1a over the sorted signal ids and statements; a proposal is stale when it no longer matches. */
export function signalFingerprint(signals: Array<Pick<StoredSignal, "id" | "statement">>) {
  const text = [...signals].sort((a, b) => a.id.localeCompare(b.id)).map((signal) => `${signal.id}\u0000${signal.statement}`).join("\u0001");
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export const ciPositioningOutputSchema = {
  type: "object",
  required: ["scores"],
  additionalProperties: false,
  properties: {
    scores: {
      type: "array",
      maxItems: 6,
      items: {
        type: "object",
        required: ["axis", "score", "confidence", "rationale", "signalIds"],
        additionalProperties: false,
        properties: {
          axis: { type: "string", minLength: 1, maxLength: 80 },
          score: { type: "number", minimum: 0, maximum: 100 },
          confidence: { type: "number", minimum: 0, maximum: 100 },
          rationale: { type: "string", minLength: 1, maxLength: 400 },
          signalIds: { type: "array", minItems: CI_POSITIONING_MIN_CITATIONS, maxItems: 12, items: { type: "string", minLength: 1, maxLength: 100 } },
        },
      },
    },
  },
} as const;

export interface PositioningRejection { index: number; axis: string | null; code: "MALFORMED_SCORE" | "UNKNOWN_AXIS" | "DUPLICATE_AXIS" | "INVALID_SCORE" | "UNKNOWN_SIGNAL_ID" | "TOO_FEW_CITATIONS" | "INVALID_RATIONALE"; message: string }

export interface ValidScore { axis: string; score: number; confidence: number; rationale: string; signalIds: string[] }

/** Keeps scores for requested axes that cite at least two distinct supplied signal ids. */
export function validatePositioningScores(output: unknown, allowedAxes: string[], allowedSignalIds: string[]) {
  const axes = new Set(allowedAxes);
  const signals = new Set(allowedSignalIds);
  const items = output && typeof output === "object" && Array.isArray((output as { scores?: unknown }).scores) ? (output as { scores: unknown[] }).scores : null;
  const scores: ValidScore[] = [];
  const rejections: PositioningRejection[] = [];
  if (!items) return { scores, rejections: [{ index: -1, axis: null, code: "MALFORMED_SCORE" as const, message: "The output has no scores array." }] };
  const seen = new Set<string>();
  items.slice(0, 6).forEach((raw, index) => {
    const item = raw as Record<string, unknown> | null;
    const axis = typeof item?.axis === "string" ? item.axis : null;
    if (!axis || !axes.has(axis)) return rejections.push({ index, axis, code: "UNKNOWN_AXIS", message: "Scores an axis that was not requested." });
    if (seen.has(axis)) return rejections.push({ index, axis, code: "DUPLICATE_AXIS", message: "Scores the same axis twice." });
    const score = typeof item?.score === "number" ? item.score : NaN;
    if (!Number.isFinite(score) || score < 0 || score > 100) return rejections.push({ index, axis, code: "INVALID_SCORE", message: "Score is not a number from 0 to 100." });
    const rationale = typeof item?.rationale === "string" ? item.rationale.trim().replace(/\s+/g, " ") : "";
    if (!rationale || rationale.length > 400) return rejections.push({ index, axis, code: "INVALID_RATIONALE", message: "Rationale is empty or too long." });
    const ids = Array.isArray(item?.signalIds) ? [...new Set(item.signalIds.filter((id): id is string => typeof id === "string"))] : [];
    const unknown = ids.filter((id) => !signals.has(id));
    if (unknown.length) return rejections.push({ index, axis, code: "UNKNOWN_SIGNAL_ID", message: `Cites signals that were not supplied: ${unknown.join(", ")}.` });
    if (ids.length < CI_POSITIONING_MIN_CITATIONS) return rejections.push({ index, axis, code: "TOO_FEW_CITATIONS", message: `Cites ${ids.length} signal${ids.length === 1 ? "" : "s"}; at least ${CI_POSITIONING_MIN_CITATIONS} are required.` });
    seen.add(axis);
    scores.push({ axis, score: Math.round(score), confidence: Math.round(Math.min(100, Math.max(0, Number(item?.confidence) || 0))), rationale, signalIds: ids });
  });
  return { scores, rejections };
}

export type PositioningScoreResult =
  | { status: "unresolved"; reason: string; safeErrorCode: string; taskId: string }
  | { status: "scored"; scores: ValidScore[]; rejections: PositioningRejection[]; taskId: string; providerId: string | null; modelId: string | null };

/** One structured task for one company over the axes it can be scored on. */
export async function scoreCompanyPositioning(input: {
  company: { id: string; name: string };
  axes: PositioningAxisDef[];
  signals: StoredSignal[];
  operationId: string;
  router?: AiReasoningRouter;
  id: () => string;
}): Promise<PositioningScoreResult> {
  const taskId = input.id();
  const signals = input.signals.slice(0, CI_POSITIONING_MAX_SIGNALS_PER_COMPANY);
  let result;
  try {
    const router = input.router ?? (await import("../ai-routing/service").then((module) => module.getServerAiRouter()))!;
    result = await router.execute<Record<string, unknown>, { scores: unknown[] }>({
      taskId,
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId: `ci-positioning-${input.operationId}`,
      taskKind: "research_synthesis",
      input: {
        company: input.company.name,
        axes: input.axes.map((axis) => ({ axis: axis.slug, label: axis.label, low: axis.lowLabel, high: axis.highLabel, rubric: axis.rubric })),
        signals: signals.map((signal) => ({
          signalId: signal.id,
          claimType: signal.claimType === 2 ? "self_description" : "third_party_experience",
          statement: signal.statement,
          topics: signal.relations.filter((relation) => relation.relationType === "taxonomy_term").map((relation) => relation.value),
        })),
      },
      instructions: [
        "Place the named company on each requested axis from 0 to 100 using only the supplied signals and the axis rubric.",
        "Self-descriptions are what the company says about itself; third-party experience is what others report. Weigh both, and say in the rationale when they disagree.",
        `Each score must cite at least ${CI_POSITIONING_MIN_CITATIONS} signalIds exactly as supplied and give a one-sentence rationale. Do not use outside knowledge.`,
        "Omit an axis when the signals do not support a position on it. Confidence uses the 0-to-100 scale.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema: ciPositioningOutputSchema,
      qualityTier: "high",
      expectedOutputTokens: 900,
      latencyPreference: "background",
      dataSensitivity: "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.05,
      maxLatencyMs: 120_000,
      validation: { schema: ciPositioningOutputSchema, requiredFields: ["scores"] },
      metadata: { company_id: input.company.id, operation_id: input.operationId, schema_version: CI_POSITIONING_SCHEMA_VERSION, policy_version: CI_POSITIONING_POLICY_VERSION },
    });
  } catch {
    return { status: "unresolved", reason: "The AI Reasoning Router could not run the positioning task.", safeErrorCode: "POSITIONING_ROUTING_FAILED", taskId };
  }
  if (result.status !== "completed" && result.status !== "completed_with_warnings") {
    return { status: "unresolved", reason: result.unresolvedReason ?? "No eligible AI model could place this company.", safeErrorCode: result.failureCode ?? "POSITIONING_UNRESOLVED", taskId: result.taskId ?? taskId };
  }
  const { scores, rejections } = validatePositioningScores(result.output, input.axes.map((axis) => axis.slug), signals.map((signal) => signal.id));
  return { status: "scored", scores, rejections, taskId: result.taskId ?? taskId, providerId: result.selectedProviderId ?? null, modelId: result.selectedModelId ?? null };
}
