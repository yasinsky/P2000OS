import type { AiReasoningRouter } from "./ai-routing/router";
import { cleanTitle } from "./dataset-files";
import { CI_MODULE_ID, CiValidationError } from "./competitive-intelligence/types";
import { logFailure } from "./monitoring";

export const MAX_TITLE_ITEMS = 25;
export const MAX_TITLE_MARKDOWN_CHARS = 1_200;

const outputSchema = {
  type: "object",
  required: ["titles"],
  additionalProperties: false,
  properties: {
    titles: {
      type: "array",
      maxItems: MAX_TITLE_ITEMS,
      items: {
        type: "object",
        required: ["key", "title"],
        additionalProperties: false,
        properties: { key: { type: "string", maxLength: 120 }, title: { type: "string", minLength: 1, maxLength: 80 } },
      },
    },
  },
} as const;

export type TitleItem = { key: string; markdown: string };

export function validateTitles(value: unknown, allowed: Set<string>): Map<string, string> | null {
  const titles = (value as { titles?: unknown } | null)?.titles;
  if (!Array.isArray(titles)) return null;
  const result = new Map<string, string>();
  for (const entry of titles) {
    const { key, title } = (entry ?? {}) as { key?: unknown; title?: unknown };
    if (typeof key !== "string" || !allowed.has(key) || result.has(key)) return null;
    const cleaned = cleanTitle(title);
    if (cleaned) result.set(key, cleaned);
  }
  return result.size === allowed.size ? result : null;
}

/**
 * One cheap "economy"-tier call names a batch of files in four words each, from their Markdown.
 * Suggestions are proposals only. Invalid or unavailable output is an explicit failure.
 */
export async function titleFiles(
  items: TitleItem[],
  dependencies: { router?: AiReasoningRouter; id?: () => string } = {},
): Promise<{ titles: Record<string, string>; source: "ai" }> {
  if (!items.length || items.length > MAX_TITLE_ITEMS || new Set(items.map((item) => item.key)).size !== items.length) {
    throw new CiValidationError(`Choose 1-${MAX_TITLE_ITEMS} files with distinct keys.`, "INVALID_TITLE_ITEMS", 400);
  }
  const scoped = items;
  try {
    const router = dependencies.router ?? (await import("./ai-routing/service")).getServerAiRouter();
    const allowed = new Set(scoped.map((item) => item.key));
    const result = await router.execute<Record<string, unknown>, { titles: { key: string; title: string }[] }>({
      taskId: (dependencies.id ?? (() => crypto.randomUUID()))(),
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId: "ci-file-titles",
      taskKind: "summarization",
      input: { files: scoped.map((item) => ({ key: item.key, markdown: item.markdown.slice(0, MAX_TITLE_MARKDOWN_CHARS) })) },
      instructions: [
        "For each file, write a title of exactly four words that says what the document is about.",
        "Use plain words, no quotes, no punctuation, no company boilerplate such as 'Fwd' or 'Newsletter' unless it is the topic.",
        "Return every key you were given, unchanged.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema,
      qualityTier: "economy",
      latencyPreference: "interactive",
      dataSensitivity: "confidential",
      expectedOutputTokens: 40 * scoped.length,
      requiresJsonSchema: true,
      maxCostUsd: 0.01,
      maxLatencyMs: 30_000,
      validation: {
        schema: outputSchema,
        requiredFields: ["titles"],
        requireNonEmpty: true,
        customValidator: (output: unknown) => ({ passed: validateTitles(output, allowed) !== null, message: "Titles must use the supplied keys." }),
      },
      metadata: { instruction_version: "ci-file-titles-v1", file_count: scoped.length },
    });
    const parsed = result.status === "completed" || result.status === "completed_with_warnings" ? validateTitles(result.output, allowed) : null;
    if (!parsed) throw new CiValidationError("AI title suggestion was not completed. Keep your title or retry.", "TITLE_SUGGESTION_UNRESOLVED", 502);
    return { titles: Object.fromEntries(parsed), source: "ai" };
  } catch (error) {
    logFailure("endpoint", "files.titles", error);
    if (error instanceof CiValidationError) throw error;
    throw new CiValidationError("AI title suggestion failed. Your file has not changed; keep your title or retry.", "TITLE_SUGGESTION_FAILED", 502);
  }
}
