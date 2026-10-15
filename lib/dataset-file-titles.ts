import type { AiReasoningRouter } from "./ai-routing/router";
import { cleanTitle } from "./dataset-files";
import { CI_MODULE_ID } from "./competitive-intelligence/types";

export const MAX_TITLE_ITEMS = 25;
const MAX_MARKDOWN_CHARS = 1_200;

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

export type TitleItem = { key: string; markdown: string; fallback: string };

/** Fallback when AI is unavailable: the subject line, trimmed to four words. */
export function fallbackTitle(item: TitleItem): string {
  return cleanTitle(item.fallback) || cleanTitle(item.markdown.replace(/^#\s*/, "").split("\n")[0]) || "Untitled file";
}

export function validateTitles(value: unknown, allowed: Set<string>): Map<string, string> | null {
  const titles = (value as { titles?: unknown } | null)?.titles;
  if (!Array.isArray(titles)) return null;
  const result = new Map<string, string>();
  for (const entry of titles) {
    const { key, title } = (entry ?? {}) as { key?: unknown; title?: unknown };
    if (typeof key !== "string" || !allowed.has(key)) return null;
    const cleaned = cleanTitle(title);
    if (cleaned) result.set(key, cleaned);
  }
  return result;
}

/**
 * One cheap "economy"-tier call names a batch of files in four words each, from their Markdown.
 * Anything the model does not return, or any failure, falls back to the subject line.
 */
export async function titleFiles(
  items: TitleItem[],
  dependencies: { router?: AiReasoningRouter; id?: () => string } = {},
): Promise<{ titles: Record<string, string>; source: "ai" | "fallback" }> {
  const scoped = items.slice(0, MAX_TITLE_ITEMS);
  const fallback = Object.fromEntries(scoped.map((item) => [item.key, fallbackTitle(item)]));
  if (!scoped.length) return { titles: {}, source: "fallback" };
  try {
    const router = dependencies.router ?? (await import("./ai-routing/service")).getServerAiRouter();
    const allowed = new Set(scoped.map((item) => item.key));
    const result = await router.execute<Record<string, unknown>, { titles: { key: string; title: string }[] }>({
      taskId: (dependencies.id ?? (() => crypto.randomUUID()))(),
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId: "ci-file-titles",
      taskKind: "summarization",
      input: { files: scoped.map((item) => ({ key: item.key, markdown: item.markdown.slice(0, MAX_MARKDOWN_CHARS) })) },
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
    if (!parsed) return { titles: fallback, source: "fallback" };
    return { titles: Object.fromEntries(scoped.map((item) => [item.key, parsed.get(item.key) ?? fallback[item.key]])), source: "ai" };
  } catch {
    return { titles: fallback, source: "fallback" };
  }
}
