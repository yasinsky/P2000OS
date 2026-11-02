import type { AiReasoningRouter } from "./ai-routing/router";
import { CI_MODULE_ID, CiValidationError } from "./competitive-intelligence/types";
import { FINDING_KINDS, type Finding, type FindingKind } from "./dataset-files-compare";
import { logFailure } from "./monitoring";

// Optional second opinion on the pairs the deterministic pass already found. It runs only on an explicit,
// separate request, goes through the AI Reasoning Router (monthly cap and confidential-provider rules apply
// there), cannot add pairs, and never changes anything on its own: the person still resolves each finding.

export const MAX_AI_PAIRS = 12;
const EXCERPT_CHARS = 300;

const outputSchema = {
  type: "object",
  required: ["results"],
  additionalProperties: false,
  properties: {
    results: {
      type: "array",
      maxItems: MAX_AI_PAIRS,
      items: {
        type: "object",
        required: ["key", "kind", "reason"],
        additionalProperties: false,
        properties: { key: { type: "string", maxLength: 200 }, kind: { type: "string", enum: [...FINDING_KINDS] }, reason: { type: "string", maxLength: 200 } },
      },
    },
  },
} as const;

export function validateAiResults(value: unknown, allowed: Set<string>): Map<string, { kind: FindingKind; reason: string }> | null {
  const results = (value as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return null;
  const out = new Map<string, { kind: FindingKind; reason: string }>();
  for (const entry of results) {
    const { key, kind, reason } = (entry ?? {}) as { key?: unknown; kind?: unknown; reason?: unknown };
    if (typeof key !== "string" || !allowed.has(key) || out.has(key) || !(FINDING_KINDS as readonly unknown[]).includes(kind) || typeof reason !== "string") return null;
    out.set(key, { kind: kind as FindingKind, reason: reason.trim().slice(0, 200) });
  }
  return out.size === allowed.size ? out : null;
}

export async function refineFindingsWithAi(
  findings: Finding[],
  dependencies: { router?: AiReasoningRouter; id?: () => string } = {},
): Promise<Finding[]> {
  const scoped = findings.slice(0, MAX_AI_PAIRS);
  if (!scoped.length) return findings;
  try {
    const router = dependencies.router ?? (await import("./ai-routing/service")).getServerAiRouter();
    const allowed = new Set(scoped.map((finding) => finding.id));
    const result = await router.execute<Record<string, unknown>, { results: { key: string; kind: FindingKind; reason: string }[] }>({
      taskId: (dependencies.id ?? (() => crypto.randomUUID()))(),
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId: "ci-file-compare",
      taskKind: "classification",
      input: { pairs: scoped.map((finding) => ({ key: finding.id, incoming: finding.incoming.text.slice(0, EXCERPT_CHARS), existing: finding.existing.text.slice(0, EXCERPT_CHARS) })) },
      instructions: [
        "For each pair, decide how the incoming statement relates to the existing statement about the same company:",
        "matches (same claim, same details), contradicts (cannot both be true), corroborates (same claim stated independently), overlaps (related but one adds or omits detail).",
        "Judge only from the two texts. Give a reason of at most one sentence. Return every key you were given, unchanged.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema,
      qualityTier: "economy",
      latencyPreference: "interactive",
      dataSensitivity: "confidential",
      expectedOutputTokens: 50 * scoped.length,
      requiresJsonSchema: true,
      maxCostUsd: 0.02,
      maxLatencyMs: 30_000,
      validation: {
        schema: outputSchema,
        requiredFields: ["results"],
        requireNonEmpty: true,
        customValidator: (output: unknown) => ({ passed: validateAiResults(output, allowed) !== null, message: "Results must use the supplied keys and kinds." }),
      },
      metadata: { instruction_version: "ci-file-compare-v1", pair_count: scoped.length },
    });
    const parsed = result.status === "completed" || result.status === "completed_with_warnings" ? validateAiResults(result.output, allowed) : null;
    if (!parsed) throw new CiValidationError("AI comparison was not completed (it may be blocked by the monthly cap or provider rules). The deterministic findings are unchanged.", "COMPARE_AI_UNRESOLVED", 502);
    return findings.map((finding) => {
      const verdict = parsed.get(finding.id);
      return verdict ? { ...finding, kind: verdict.kind, rationale: verdict.reason || finding.rationale, by: "ai" as const } : finding;
    });
  } catch (error) {
    logFailure("endpoint", "files.compare", error);
    if (error instanceof CiValidationError) throw error;
    throw new CiValidationError("AI comparison failed. The deterministic findings are unchanged; nothing was added.", "COMPARE_AI_FAILED", 502);
  }
}
