import type { AiReasoningRouter } from "../ai-routing/router";
import { buildCardInput, PAGE_CARD_SCHEMA_VERSION, pageCardSchema, validatePageCard } from "./page-card";
import type { D1PageCardRepository } from "./page-card-repository";
import { parsePageStructure } from "./page-structure";
import type { D1PageStructureRepository } from "./page-structure-repository";
import type { PageType } from "./page-type";
import { CI_MODULE_ID } from "./types";

/**
 * Writes page cards: one model call per page whose readable content is new, none for a page whose
 * content did not change since an earlier card of the same URL. The page is re-parsed from the
 * stored evidence, so block pointers resolve to the same text the shadow tables describe. Cards the
 * checks reject are saved as rejected (so they are not retried forever) and never reach readers.
 */

type RouterSource = AiReasoningRouter | (() => Promise<AiReasoningRouter | null | undefined>);

/** Output budget for one card, including a reasoning model's thinking tokens. */
export const CARD_OUTPUT_TOKENS = 4_000;

export interface PageCardRun {
  examined: number;
  written: number;
  reused: number;
  rejected: number;
  failed: Array<{ evidenceId: string; reason: string }>;
  costUsd: number;
}

export async function writePageCards(options: {
  cards: D1PageCardRepository;
  structures: Pick<D1PageStructureRepository, "chromeBlockIds">;
  router: RouterSource;
  limit: number;
  operationId: string;
  now?: () => Date;
  id?: () => string;
}): Promise<PageCardRun> {
  const run: PageCardRun = { examined: 0, written: 0, reused: 0, rejected: 0, failed: [], costUsd: 0 };
  const router = typeof options.router === "function" ? await options.router() : options.router;
  if (!router) return run;
  const now = options.now ?? (() => new Date());
  const id = options.id ?? (() => crypto.randomUUID());

  for (const row of await options.cards.pending(options.limit)) {
    run.examined += 1;
    try {
      const url = row.canonicalUrl ?? undefined;
      const page = parsePageStructure(row.originalContent, { url, boilerplateBlockIds: await options.structures.chromeBlockIds(row.companyId) });
      const pageType = row.pageType as PageType;
      const input = buildCardInput(page, pageType, row.canonicalUrl ?? "");
      const common = {
        evidenceId: row.evidenceId, companyId: row.companyId, canonicalUrl: row.canonicalUrl, pageType: row.pageType,
        templateKey: row.templateKey, fingerprint: input.fingerprint, schemaVersion: PAGE_CARD_SCHEMA_VERSION, now: now().toISOString(),
      };

      const earlier = await options.cards.reusable(row.companyId, row.canonicalUrl, input.fingerprint);
      if (earlier) {
        await options.cards.save({ ...common, status: "reused", reusedFrom: earlier.evidenceId, cardJson: earlier.cardJson });
        run.reused += 1;
        continue;
      }

      const response = await router.execute<Record<string, unknown>, Record<string, unknown>>({
        projectId: "pmm-os",
        moduleId: CI_MODULE_ID,
        workflowId: `ci-page-card-${options.operationId}`,
        taskId: id(),
        taskKind: "extraction",
        outputFormat: "structured",
        qualityTier: "standard",
        latencyPreference: "background",
        // Public web pages only.
        dataSensitivity: "public",
        requiresJsonSchema: true,
        // The tier caps this at 30 s whatever is asked.
        maxLatencyMs: 30_000,
        input: input.prompt,
        instructions: [
          "Describe one page of a company's public website objectively, as a neutral analyst would. Use only the supplied blocks, items and links; never use outside knowledge about the company.",
          "purpose: what the page is for, in one sentence. reader: the audience the page itself is written for (for example IT security leads, or prospective customers), or null when it does not say; it is never the person reading your description. summary: what it says. takeaway: what a reader of the page should conclude or do, from that reader's point of view.",
          "topics: only from the allowed list, only when the page is clearly about them. keywords: short lower-case phrases that appear on the page.",
          "keyPoints: up to six distinct statements the page makes, each citing one to three block ids (b1, b2, ...). Do not repeat the same point, and skip navigation, cookie, legal and promotional filler.",
          "mainBlocks: the blocks that carry the page's own information. secondaryBlocks: supporting or related material (asides, teasers of other pages, author boxes). Use block ids exactly as supplied.",
          "figures: numbers, prices, percentages, counts and limits stated on the page; value must be copied exactly as written in the cited block. dates: only dates the page states, as YYYY-MM-DD or YYYY-MM, with what each one means.",
          "ctas: up to six links (ids l1, l2, ...) that invite the reader to act, with the intent. For a listing page the items are the content: describe what they cover rather than quoting them.",
          "Length: purpose and takeaway under 200 characters, summary under 300, each key point under 200, at most eight keywords. Every field is required; use an empty list when there is nothing to report. If the page says very little, return fewer points rather than inventing any.",
        ].join(" "),
        outputSchema: pageCardSchema,
        // This is also the provider's output cap, and a reasoning model spends part of it thinking: 1,400
        // truncated most cards mid-JSON in production. The standard tier allows 30 s per task, so one
        // attempt has to succeed; a page that does not stays pending and is retried.
        expectedOutputTokens: CARD_OUTPUT_TOKENS,
        maxCostUsd: 0.08,
        validation: { schema: pageCardSchema, requiredFields: ["purpose", "summary", "keyPoints"] },
        metadata: { operation_id: options.operationId, schema_version: PAGE_CARD_SCHEMA_VERSION, evidence_id: row.evidenceId },
      });
      const cost = response.usage?.estimatedCostUsd ?? response.usage?.providerReportedCostUsd ?? null;
      run.costUsd += cost ?? 0;
      const output = response.status === "completed" || response.status === "completed_with_warnings" ? response.output : null;
      if (!output) {
        run.failed.push({ evidenceId: row.evidenceId, reason: response.unresolvedReason ?? response.status });
        continue;
      }
      const checked = validatePageCard(output, input, page, pageType);
      if (!checked.card) {
        await options.cards.save({ ...common, status: "rejected", rejection: checked.rejection, dropped: checked.dropped, modelId: response.selectedModelId ?? null, costUsd: cost });
        run.rejected += 1;
        continue;
      }
      await options.cards.save({ ...common, status: "ok", cardJson: JSON.stringify(checked.card), dropped: checked.dropped, modelId: response.selectedModelId ?? null, costUsd: cost });
      run.written += 1;
    } catch (error) {
      run.failed.push({ evidenceId: row.evidenceId, reason: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
    }
  }
  run.costUsd = Number(run.costUsd.toFixed(4));
  return run;
}
