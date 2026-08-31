import type { CiEvidenceSummary, CiInsight } from "./types";

export const CI_BRIEF_MIN_DISTINCT_EVIDENCE = 2;
export const CI_BRIEF_MAX_EVIDENCE_AGE_DAYS = 90;

export function assessBriefReadiness(
  evidence: Array<Pick<CiEvidenceSummary, "normalizedHash" | "publishedAt" | "retrievedAt">>,
  insights: Array<Pick<CiInsight, "id">>,
  now: Date,
) {
  const distinctEvidenceCount = new Set(
    evidence.map((item) => item.normalizedHash).filter(Boolean),
  ).size;
  const cutoff = now.getTime() - CI_BRIEF_MAX_EVIDENCE_AGE_DAYS * 86_400_000;
  const recentEvidenceCount = evidence.filter((item) => {
    const timestamp = new Date(item.publishedAt ?? item.retrievedAt).getTime();
    return Number.isFinite(timestamp) && timestamp >= cutoff;
  }).length;
  const missing: string[] = [];
  if (distinctEvidenceCount < CI_BRIEF_MIN_DISTINCT_EVIDENCE) {
    missing.push(
      `At least ${CI_BRIEF_MIN_DISTINCT_EVIDENCE} distinct evidence records are required; ${distinctEvidenceCount} are available.`,
    );
  }
  if (!recentEvidenceCount) {
    missing.push(
      `At least one evidence record retrieved or published in the last ${CI_BRIEF_MAX_EVIDENCE_AGE_DAYS} days is required.`,
    );
  }
  if (!insights.length) {
    missing.push("At least one completed evidence-backed insight is required.");
  }
  return {
    status: missing.length ? "insufficient" as const : "ready" as const,
    distinctEvidenceCount,
    recentEvidenceCount,
    insightCount: insights.length,
    missing,
  };
}

export function buildInsufficientBrief(input: {
  companyName: string;
  generatedAt: string;
  evidenceIds: string[];
  readiness: ReturnType<typeof assessBriefReadiness>;
}) {
  return [
    `# ${input.companyName} competitive brief — not ready`,
    "",
    "Status: insufficient evidence for a reliable competitive brief.",
    "",
    `Checked ${input.generatedAt}. This deterministic readiness check did not run or spend on an AI model.`,
    "",
    "## What is missing",
    "",
    ...input.readiness.missing.map((item) => `- ${item}`),
    "",
    "## Next step",
    "",
    "- Capture current company evidence, complete evidence analysis, then regenerate the brief.",
    "",
    "## Available provenance",
    "",
    `- Evidence versions inspected: ${input.evidenceIds.join(", ") || "none"}`,
    "- Brief readiness gate: deterministic PMM OS Phase 0",
  ].join("\n");
}
