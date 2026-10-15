import type { AiReasoningRouter } from "./ai-routing/router";
import { CI_MODULE_ID } from "./competitive-intelligence/types";
import {
  MAX_SENTIMENT_STATEMENTS, SENTIMENT_BATCH_SIZE, SENTIMENT_MAX_COST_PER_BATCH_USD, batchesOf, sentimentOutputSchema, validateSentimentOutput,
  type Sentiment, type SentimentResult,
} from "./statement-sentiment";
import type { Statement } from "./statements";

// Server only: this is the model call. The client imports ./statement-sentiment instead.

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
    // Short local ids keep the reply small: long evidence ids made the model run out of output tokens.
    const ids = batch.map((_, index) => `s${index + 1}`);
    const result = await router.execute<Record<string, unknown>, { results: SentimentResult[] }>({
      taskId: newId(),
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId: "ci-statement-sentiment",
      taskKind: "classification",
      input: { statements: batch.map((statement, index) => ({ id: ids[index], company: statement.companyName, text: statement.text })) },
      instructions: [
        "Label the sentiment of each statement: the tone of that statement toward the company or product it describes, as a product marketing reader would judge it.",
        "positive: a favourable claim, achievement, launch, or good news. negative: a problem, risk, criticism, loss, delay, or bad news. neutral: factual or informational with no favourable or unfavourable slant. mixed: clearly contains both.",
        "Judge only the supplied text. Do not use outside knowledge and do not decide who benefits from the statement.",
        "Return exactly one result per supplied id, using only the supplied ids, and a confidence between 0 and 1.",
        "Return concise structured output, never hidden chain-of-thought.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema: sentimentOutputSchema,
      qualityTier: "economy",
      latencyPreference: "interactive",
      dataSensitivity: "confidential",
      // The economy model is a reasoning model: hidden reasoning tokens count against this cap, so it needs headroom far beyond the visible reply.
      expectedOutputTokens: 25 * batch.length + 4500,
      requiresJsonSchema: true,
      maxCostUsd: SENTIMENT_MAX_COST_PER_BATCH_USD,
      maxLatencyMs: 60_000,
      validation: {
        schema: sentimentOutputSchema,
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
    const byId = new Map(batch.map((statement, index) => [ids[index], statement]));
    for (const item of parsed) {
      run.labelled.set(byId.get(item.id)!.key, { label: item.label, confidence: item.confidence, taskId: result.taskId ?? null });
    }
  }
  return run;
}
