// Deterministic evidence-grounding for AI-generated email summaries: every
// quoted claim must be a verbatim substring of the actual body, note, or
// comment text it claims to come from. Mirrors the pattern in
// lib/competitive-intelligence/analysis-output.ts, scoped to one email's
// already-separated fields instead of public competitor evidence.
import type { EmailIntakeAnalysisOutput } from "./types";

export const EMAIL_ANALYSIS_INSTRUCTION_VERSION = "email-analysis-instructions-v1";
export const EMAIL_ANALYSIS_SCHEMA_VERSION = "email-analysis-schema-v1";

const factSchema = {
  type: "object",
  required: ["text", "source", "quote"],
  additionalProperties: false,
  properties: {
    text: { type: "string", minLength: 1, maxLength: 400 },
    source: { type: "string", enum: ["body", "note", "comment"] },
    quote: { type: "string", minLength: 1, maxLength: 400 },
  },
};

export const emailAnalysisOutputSchema = {
  type: "object",
  required: ["summary", "context", "keyFacts", "nextSteps"],
  additionalProperties: false,
  properties: {
    summary: { type: "string", minLength: 1, maxLength: 800 },
    context: { type: "string", minLength: 1, maxLength: 500 },
    keyFacts: { type: "array", maxItems: 8, items: factSchema },
    nextSteps: {
      type: "array",
      maxItems: 5,
      items: {
        type: "object",
        required: ["text", "basis"],
        additionalProperties: false,
        properties: {
          text: { type: "string", minLength: 1, maxLength: 300 },
          basis: {
            anyOf: [
              { type: "string", maxLength: 400 },
              { type: "null" },
            ],
          },
        },
      },
    },
  },
} as const;

export type EmailAnalysisSourceText = {
  body: string;
  note: string;
  comment: string;
};

function quoteFoundIn(quote: string, haystack: string) {
  return quote.length > 0 && haystack.includes(quote);
}

export function validateEmailAnalysisOutput(
  value: unknown,
  sources: EmailAnalysisSourceText,
): EmailIntakeAnalysisOutput | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.summary !== "string" || !candidate.summary.trim()
    || typeof candidate.context !== "string" || !candidate.context.trim()
  ) return null;
  if (!Array.isArray(candidate.keyFacts) || !Array.isArray(candidate.nextSteps)) return null;

  const keyFacts: EmailIntakeAnalysisOutput["keyFacts"] = [];
  for (const raw of candidate.keyFacts.slice(0, 8)) {
    if (!raw || typeof raw !== "object") return null;
    const fact = raw as Record<string, unknown>;
    if (
      typeof fact.text !== "string"
      || !fact.text.trim()
      || (fact.source !== "body" && fact.source !== "note" && fact.source !== "comment")
      || typeof fact.quote !== "string"
      || !quoteFoundIn(fact.quote, sources[fact.source])
    ) {
      return null;
    }
    keyFacts.push({ text: fact.text.trim(), source: fact.source, quote: fact.quote.trim() });
  }

  const combinedCorpus = `${sources.body}\n${sources.note}\n${sources.comment}`;
  const nextSteps: EmailIntakeAnalysisOutput["nextSteps"] = [];
  for (const raw of candidate.nextSteps.slice(0, 5)) {
    if (!raw || typeof raw !== "object") return null;
    const step = raw as Record<string, unknown>;
    if (typeof step.text !== "string" || !step.text.trim()) return null;
    const basis = step.basis == null ? null : typeof step.basis === "string" ? step.basis.trim() : undefined;
    if (basis === undefined) return null;
    if (basis && !quoteFoundIn(basis, combinedCorpus)) return null;
    nextSteps.push({ text: step.text.trim(), basis: basis || null });
  }

  return {
    summary: candidate.summary.trim(),
    context: candidate.context.trim(),
    keyFacts,
    nextSteps,
  };
}

export function buildEmailAnalysisTaskOptions(sources: EmailAnalysisSourceText) {
  return {
    outputFormat: "structured" as const,
    outputSchema: emailAnalysisOutputSchema,
    // The standard tier caps the entire workflow at 30 seconds, while a
    // configured provider attempt can legitimately consume ~26 seconds. Use
    // high only for enough latency headroom to execute the planned fallback;
    // the explicit $0.10 and two-attempt caps below keep cost/retries bounded.
    qualityTier: "high" as const,
    expectedOutputTokens: 3_200,
    latencyPreference: "background" as const,
    dataSensitivity: "confidential" as const,
    requiresJsonSchema: true,
    maxCostUsd: 0.1,
    maxLatencyMs: 120_000,
    retryPolicyOverride: {
      maxTotalAttempts: 2,
      maxAttemptsPerModel: 1,
      maxDistinctModels: 2,
      allowSameModelRetry: false,
      allowFallbackModel: true,
      preferFallbackOnTimeout: true,
    },
    validation: {
      schema: emailAnalysisOutputSchema,
      requiredFields: ["summary", "context", "keyFacts", "nextSteps"],
      requireNonEmpty: true,
      customValidator: (output: unknown) => ({
        passed: validateEmailAnalysisOutput(output, sources) !== null,
        message: "Output must quote real body, note, or comment text for every key fact and cited next step.",
      }),
    },
  };
}
