import {
  CI_STAGE_POLICY_VERSION,
  isBuyingStageSlug,
  resolveStage,
  stagePrior,
} from "./stage-prior";

/**
 * Pipeline step that stores the deterministic stage prior next to the AI result and writes
 * the resulting buying_stage classification. The prior always runs; the AI result is added
 * when the analysis task returns one. With no eligible model the prior classifies alone.
 */

export interface StageRecord {
  evidenceId: string;
  priorSlug: string | null;
  priorRule: string | null;
  priorConfidence: number | null;
  priorVersion: string | null;
  aiSlug: string | null;
  aiConfidence: number | null;
  aiExcerpt: string | null;
  effectiveSlug: string | null;
  effectiveConfidence: number | null;
  agreement: "prior_only" | "ai_only" | "agree" | "disagree" | null;
  operationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StageSink {
  getEvidenceStageRecord(evidenceId: string): Promise<StageRecord | null>;
  saveEvidenceStage(record: StageRecord): Promise<unknown>;
  writeStageClassification(
    evidenceId: string,
    resolved: { slug: string; confidence: number; source: "stage_prior" | "stage_ai" } | null,
    id: () => string,
    now: string,
  ): Promise<unknown>;
}

export interface AiStageResult {
  slug: string;
  /** 0 to 100 as returned by the model. */
  confidence: number;
  excerpt: string | null;
}

export async function recordEvidenceStage(
  sink: StageSink | null | undefined,
  input: {
    evidenceId: string;
    url?: string | null;
    title?: string | null;
    ai?: AiStageResult | null;
    operationId?: string | null;
    id: () => string;
    now: () => Date;
  },
) {
  if (!sink) return null;
  const nowIso = input.now().toISOString();
  const prior = stagePrior({ url: input.url, title: input.title });
  const existing = await sink.getEvidenceStageRecord(input.evidenceId);
  const ai = input.ai && isBuyingStageSlug(input.ai.slug)
    ? { slug: input.ai.slug, confidence: Math.min(1, Math.max(0, input.ai.confidence / 100)), excerpt: input.ai.excerpt }
    : existing?.aiSlug && existing.aiConfidence != null
      ? { slug: existing.aiSlug, confidence: existing.aiConfidence, excerpt: existing.aiExcerpt }
      : null;
  if (!prior && !ai) return null;
  const resolved = resolveStage(
    prior ? { slug: prior.slug, confidence: prior.confidence } : null,
    ai ? { slug: ai.slug, confidence: ai.confidence } : null,
  );
  await sink.saveEvidenceStage({
    evidenceId: input.evidenceId,
    priorSlug: prior?.slug ?? null,
    priorRule: prior?.ruleId ?? null,
    priorConfidence: prior?.confidence ?? null,
    priorVersion: prior ? CI_STAGE_POLICY_VERSION : null,
    aiSlug: ai?.slug ?? null,
    aiConfidence: ai?.confidence ?? null,
    aiExcerpt: ai?.excerpt ?? null,
    effectiveSlug: resolved?.slug ?? null,
    effectiveConfidence: resolved?.confidence ?? null,
    agreement: resolved?.agreement ?? null,
    operationId: input.operationId ?? existing?.operationId ?? null,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  });
  await sink.writeStageClassification(input.evidenceId, resolved, input.id, nowIso);
  return { prior, ai, resolved };
}
