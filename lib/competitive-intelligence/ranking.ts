/**
 * 1.0.0: the original weights.
 * 1.1.0: occurrence count (the same claim corroborated on several pages) adds a bounded
 * amount to the evidence-quality component. Weights are unchanged. Stored insights keep the
 * policy version they were ranked under; nothing here re-ranks history.
 */
export const CI_RANKING_POLICY_VERSION = "1.1.0";
export const CI_RANKING_POLICY_VERSIONS = ["1.0.0", "1.1.0"] as const;
export type CiRankingPolicyVersion = (typeof CI_RANKING_POLICY_VERSIONS)[number];

/** Each corroborating page beyond the first adds this much evidence quality, up to the cap. */
export const CI_OCCURRENCE_QUALITY_STEP = 4;
export const CI_OCCURRENCE_QUALITY_CAP = 12;

/** Bounded evidence-quality bonus for an occurrence count; 0 for one page or fewer. */
export function occurrenceQualityBonus(occurrenceCount: number | null | undefined) {
  if (!Number.isFinite(occurrenceCount) || (occurrenceCount as number) <= 1) return 0;
  return Math.min(CI_OCCURRENCE_QUALITY_CAP, Math.floor(((occurrenceCount as number) - 1) * CI_OCCURRENCE_QUALITY_STEP));
}

export const CI_RANKING_WEIGHTS = {
  strategicImportance: 0.25,
  relevance: 0.2,
  confidence: 0.15,
  evidenceQuality: 0.15,
  novelty: 0.1,
  recency: 0.1,
  feedback: 0.05,
} as const;

export interface RankingInput {
  strategicImportance: number;
  relevance: number;
  confidence: number;
  evidenceQuality: number;
  novelty: number;
  publishedAt?: string | null;
  retrievedAt: string;
  feedback?: number;
  /** Distinct pages that carry the same claim (a signal's occurrence count). Used from policy 1.1.0. */
  occurrenceCount?: number;
}

export interface RankingResult {
  strategicImportance: number;
  relevance: number;
  confidence: number;
  evidenceQuality: number;
  novelty: number;
  recency: number;
  feedback: number;
  finalScore: number;
  policyVersion: string;
}

export function clampScore(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function recencyScore(date: string, now = new Date()) {
  const timestamp = new Date(date).getTime();
  if (!Number.isFinite(timestamp)) return 0;
  const ageDays = Math.max(0, (now.getTime() - timestamp) / 86_400_000);
  if (ageDays <= 7) return 100;
  if (ageDays <= 30) return 85;
  if (ageDays <= 90) return 65;
  if (ageDays <= 180) return 40;
  if (ageDays <= 365) return 20;
  return 5;
}

export function rankInsight(
  input: RankingInput,
  now = new Date(),
  options: { policyVersion?: CiRankingPolicyVersion } = {},
): RankingResult {
  const policyVersion = options.policyVersion ?? CI_RANKING_POLICY_VERSION;
  // Under 1.0.0 occurrences do not exist, so re-scoring a stored insight reproduces its score.
  const qualityBonus = policyVersion === "1.0.0" ? 0 : occurrenceQualityBonus(input.occurrenceCount);
  const components = {
    strategicImportance: clampScore(input.strategicImportance),
    relevance: clampScore(input.relevance),
    confidence: clampScore(input.confidence),
    evidenceQuality: clampScore(input.evidenceQuality + qualityBonus),
    novelty: clampScore(input.novelty),
    recency: recencyScore(input.publishedAt ?? input.retrievedAt, now),
    feedback: clampScore(input.feedback ?? 50),
  };
  const finalScore = clampScore(
    components.strategicImportance * CI_RANKING_WEIGHTS.strategicImportance +
      components.relevance * CI_RANKING_WEIGHTS.relevance +
      components.confidence * CI_RANKING_WEIGHTS.confidence +
      components.evidenceQuality * CI_RANKING_WEIGHTS.evidenceQuality +
      components.novelty * CI_RANKING_WEIGHTS.novelty +
      components.recency * CI_RANKING_WEIGHTS.recency +
      components.feedback * CI_RANKING_WEIGHTS.feedback,
  );
  return {
    ...components,
    finalScore,
    policyVersion,
  };
}

export function compareRankedInsights(
  a: { finalScore: number; generatedAt: string; id: string },
  b: { finalScore: number; generatedAt: string; id: string },
) {
  return (
    b.finalScore - a.finalScore ||
    b.generatedAt.localeCompare(a.generatedAt) ||
    a.id.localeCompare(b.id)
  );
}

