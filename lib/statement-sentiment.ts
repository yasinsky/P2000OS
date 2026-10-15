import type { AiReasoningRouter } from "./ai-routing/router";
import { CI_MODULE_ID } from "./competitive-intelligence/types";
import type { Statement } from "./statements";

// Sentiment is the tone of one statement toward the company or product it
// describes, as a marketing reader would judge it. A model suggests it, a person
// can correct it, and a person's label is never overwritten by a later run.

export const SENTIMENTS = ["positive", "neutral", "negative", "mixed"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

export const SENTIMENT_BATCH_SIZE = 40;
export const MAX_SENTIMENT_STATEMENTS = 120;
export const SENTIMENT_MAX_COST_PER_BATCH_USD = 0.05;

export type SentimentRecord = { label: Sentiment; source: "ai" | "user"; confidence: number | null };
export type SentimentResult = { id: string; label: Sentiment; confidence: number };

/** Model labels never replace a person's label; a person's label always replaces a model's. */
export const STATEMENT_SENTIMENT_UPSERT_SQL = `
  INSERT INTO ci_statement_sentiment (statement_key, evidence_id, label, source, confidence, ai_task_id, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(statement_key) DO UPDATE SET label = excluded.label, source = excluded.source,
    confidence = excluded.confidence, ai_task_id = excluded.ai_task_id, updated_at = excluded.updated_at
  WHERE excluded.source = 'user' OR ci_statement_sentiment.source != 'user'
`;

export function isSentiment(value: unknown): value is Sentiment {
  return typeof value === "string" && (SENTIMENTS as readonly string[]).includes(value);
}

const outputSchema = {
  type: "object",
  required: ["results"],
  additionalProperties: false,
  properties: {
    results: {
      type: "array",
      maxItems: SENTIMENT_BATCH_SIZE,
      items: {
        type: "object",
        required: ["id", "label", "confidence"],
        additionalProperties: false,
        properties: {
          id: { type: "string", maxLength: 160 },
          label: { type: "string", enum: [...SENTIMENTS] },
          confidence: { type: "number", minimum: 0, maximum: 1 },
        },
      },
    },
  },
} as const;

/** Every supplied id exactly once, with a known label and a 0-1 confidence; anything else is rejected. */
export function validateSentimentOutput(value: unknown, expectedIds: string[]): SentimentResult[] | null {
  if (!value || typeof value !== "object") return null;
  const results = (value as { results?: unknown }).results;
  if (!Array.isArray(results) || results.length !== expectedIds.length) return null;
  const expected = new Set(expectedIds);
  const seen = new Set<string>();
  const out: SentimentResult[] = [];
  for (const item of results) {
    if (!item || typeof item !== "object") return null;
    const { id, label, confidence } = item as Record<string, unknown>;
    if (typeof id !== "string" || !expected.has(id) || seen.has(id)) return null;
    if (!isSentiment(label) || typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1)) return null;
    seen.add(id);
    out.push({ id, label, confidence });
  }
  return out;
}

export function batchesOf<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let index = 0; index < items.length; index += size) batches.push(items.slice(index, index + size));
  return batches;
}

export type SentimentRun = {
  /** Keyed by statement key. */
  labelled: Map<string, { label: Sentiment; confidence: number; taskId: string | null }>;
  unresolved: number;
  reason: string | null;
};

export async function classifyStatements(
  statements: Statement[],
  dependencies: { router?: AiReasoningRouter; id?: () => string } = {},
): Promise<SentimentRun> {
  const run: SentimentRun = { labelled: new Map(), unresolved: 0, reason: null };
  const scoped = statements.slice(0, MAX_SENTIMENT_STATEMENTS);
  if (!scoped.length) return run;
  const router = dependencies.router ?? (await import("./ai-routing/service")).getServerAiRouter();
  const newId = dependencies.id ?? (() => crypto.randomUUID());
  for (const batch of batchesOf(scoped, SENTIMENT_BATCH_SIZE)) {
    const ids = batch.map((statement) => statement.id);
    const result = await router.execute<Record<string, unknown>, { results: SentimentResult[] }>({
      taskId: newId(),
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId: "ci-statement-sentiment",
      taskKind: "classification",
      input: { statements: batch.map((statement) => ({ id: statement.id, company: statement.companyName, text: statement.text })) },
      instructions: [
        "Label the sentiment of each statement: the tone of that statement toward the company or product it describes, as a product marketing reader would judge it.",
        "positive: a favourable claim, achievement, launch, or good news. negative: a problem, risk, criticism, loss, delay, or bad news. neutral: factual or informational with no favourable or unfavourable slant. mixed: clearly contains both.",
        "Judge only the supplied text. Do not use outside knowledge and do not decide who benefits from the statement.",
        "Return exactly one result per supplied id, using only the supplied ids, and a confidence between 0 and 1.",
        "Return concise structured output, never hidden chain-of-thought.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema,
      qualityTier: "economy",
      latencyPreference: "interactive",
      dataSensitivity: "confidential",
      expectedOutputTokens: 30 * batch.length + 60,
      requiresJsonSchema: true,
      maxCostUsd: SENTIMENT_MAX_COST_PER_BATCH_USD,
      maxLatencyMs: 60_000,
      validation: {
        schema: outputSchema,
        requiredFields: ["results"],
        requireNonEmpty: true,
        customValidator: (output: unknown) => ({
          passed: validateSentimentOutput(output, ids) !== null,
          message: "Return exactly one result per supplied statement id with a known label.",
        }),
      },
      metadata: { instruction_version: "ci-statement-sentiment-v1", statement_count: batch.length },
    });
    const parsed = result.status === "completed" || result.status === "completed_with_warnings"
      ? validateSentimentOutput((result.output as { results?: unknown } | undefined) ?? null, ids)
      : null;
    if (!parsed) {
      run.unresolved += batch.length;
      run.reason ??= result.unresolvedReason ?? "The model's answer could not be used.";
      continue;
    }
    const byId = new Map(batch.map((statement) => [statement.id, statement]));
    for (const item of parsed) {
      run.labelled.set(byId.get(item.id)!.key, { label: item.label, confidence: item.confidence, taskId: result.taskId ?? null });
    }
  }
  return run;
}
