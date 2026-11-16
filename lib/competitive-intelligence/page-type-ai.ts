import type { AiReasoningRouter } from "../ai-routing/router";
import { PAGE_TYPES, type PageType } from "./page-type";
import type { D1PageTemplateRepository, TemplateRow } from "./page-template-repository";
import { CI_MODULE_ID } from "./types";

/**
 * Settles the type of a page template with a model, once per template. The model sees a compact
 * description of one example page (URL, title, counts, headings, a few item titles, the first
 * readable blocks), never the whole page, and every page recorded under the template then shares
 * the answer. Without an eligible model nothing changes: the heuristic guess stays in place.
 */

export const PAGE_TYPE_SCHEMA_VERSION = "ci_page_type_v1";

export const pageTypeSchema = {
  type: "object",
  required: ["pageType", "confidence", "rationale"],
  additionalProperties: false,
  properties: {
    pageType: { type: "string", enum: [...PAGE_TYPES] },
    confidence: { type: "number", minimum: 0, maximum: 100 },
    rationale: { type: "string", minLength: 1, maxLength: 240 },
  },
} as const;

const DEFINITIONS: Record<PageType, string> = {
  home: "the site's front page",
  product: "describes a product, platform, feature or solution",
  pricing: "plans and prices",
  landing: "a campaign, demo, contact or sign-up page",
  blog_index: "a listing of blog posts, articles, news items or resources",
  blog_post: "one article, post, whitepaper or resource",
  press_index: "a listing of press releases or newsroom items",
  press_release: "one press release or newsroom item",
  case_study_index: "a listing of customer stories",
  case_study: "one customer story",
  changelog: "release notes or product updates, usually many dated entries",
  help_index: "the landing or category page of a help centre or knowledge base",
  help_article: "one help or knowledge-base article",
  docs_reference: "technical documentation or API reference",
  forum_index: "a community forum listing",
  forum_thread: "one forum thread or question",
  careers: "jobs and hiring",
  legal: "privacy, terms, cookies, security policy",
  about: "about the company, team or leadership",
  other: "none of the above",
};

export interface PageTypeAiResult {
  examined: number;
  settled: number;
  skipped: number;
  failed: Array<{ templateKey: string; reason: string }>;
}

type RouterSource = AiReasoningRouter | (() => Promise<AiReasoningRouter | null | undefined>);

export async function settleUncertainTemplates(options: {
  templates: D1PageTemplateRepository;
  router: RouterSource;
  limit: number;
  operationId: string;
  now?: () => Date;
  id?: () => string;
}): Promise<PageTypeAiResult> {
  const result: PageTypeAiResult = { examined: 0, settled: 0, skipped: 0, failed: [] };
  const router = typeof options.router === "function" ? await options.router() : options.router;
  if (!router) return result;
  const now = options.now ?? (() => new Date());
  const id = options.id ?? (() => crypto.randomUUID());

  for (const template of await options.templates.uncertain(options.limit)) {
    result.examined += 1;
    try {
      const description = await options.templates.describe(template as TemplateRow);
      if (!description) { result.skipped += 1; continue; }
      const response = await router.execute<Record<string, unknown>, { pageType: PageType; confidence: number; rationale: string }>({
        projectId: "pmm-os",
        moduleId: CI_MODULE_ID,
        workflowId: `ci-page-type-${options.operationId}`,
        taskId: id(),
        taskKind: "classification",
        outputFormat: "structured",
        qualityTier: "economy",
        latencyPreference: "background",
        // Public web pages only.
        dataSensitivity: "public",
        requiresJsonSchema: true,
        maxLatencyMs: 60_000,
        input: { page: description, pageTypes: DEFINITIONS },
        instructions: [
          "Decide what kind of page this is on a company's public website, using pageTypes as the only allowed answers.",
          "Judge by what the page is for and how it is laid out: the URL, title, headings, the listed items and the opening text. A page that lists many links to similar items is an index; a page about one item is a post, release or article.",
          "heuristicGuess is a weak automatic guess made from the URL alone; overrule it when the evidence says otherwise.",
          "confidence uses 0 to 100: above 85 only when the headings and structure clearly agree. rationale is one plain sentence naming what decided it.",
        ].join(" "),
        outputSchema: pageTypeSchema,
        expectedOutputTokens: 150,
        maxCostUsd: 0.01,
        validation: { schema: pageTypeSchema, requiredFields: ["pageType", "confidence"] },
        metadata: { operation_id: options.operationId, schema_version: PAGE_TYPE_SCHEMA_VERSION, template_key: template.templateKey },
      });
      const output = response.status === "completed" || response.status === "completed_with_warnings" ? response.output : null;
      if (!output || !(PAGE_TYPES as readonly string[]).includes(output.pageType)) { result.skipped += 1; continue; }
      await options.templates.settle(template, {
        type: output.pageType,
        confidence: Math.max(0, Math.min(0.95, Number(output.confidence) / 100)),
        source: "ai",
        rationale: String(output.rationale ?? ""),
        modelId: response.selectedModelId ?? null,
        now: now().toISOString(),
      });
      result.settled += 1;
    } catch (error) {
      result.failed.push({ templateKey: template.templateKey, reason: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
    }
  }
  return result;
}
