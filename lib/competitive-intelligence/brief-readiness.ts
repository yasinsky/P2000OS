import {
  declareReadiness,
  minDistinctEvidence,
  minInsights,
  minRecentEvidence,
  officialSourceRequired,
  type ReadinessEvidence,
} from "./readiness";
import type { CiInsight, CiOrganisationCategory } from "./types";

export const CI_BRIEF_MIN_DISTINCT_EVIDENCE = 2;
export const CI_BRIEF_MAX_EVIDENCE_AGE_DAYS = 90;

/** The Phase 0 brief gate as one readiness declaration (plan section 4.1). */
export const BRIEF_READINESS = declareReadiness({
  name: "brief",
  requirements: [
    minDistinctEvidence(CI_BRIEF_MIN_DISTINCT_EVIDENCE),
    minRecentEvidence(CI_BRIEF_MAX_EVIDENCE_AGE_DAYS),
    minInsights(1),
    officialSourceRequired({
      when: (input) => input.category === "industry_governance",
      message: () =>
        "At least one evidence record flagged as an official source (regulator, standards body, or similar) is required for an industry-governance brief.",
    }),
  ],
});

export function assessBriefReadiness(
  evidence: Array<Pick<ReadinessEvidence, "normalizedHash" | "publishedAt" | "retrievedAt"> & { isOfficialSource?: boolean }>,
  /** Insights and Signals both count: either is an evidence-backed finding. */
  insights: Array<Pick<CiInsight, "id">>,
  now: Date,
  category: CiOrganisationCategory = "competitor",
) {
  const verdict = BRIEF_READINESS.assess({ evidence, insights, now, category });
  return {
    status: verdict.status,
    distinctEvidenceCount: verdict.counts.distinctEvidence,
    recentEvidenceCount: verdict.counts.recentEvidence,
    officialEvidenceCount: verdict.counts.officialEvidence,
    insightCount: verdict.counts.insights,
    missing: verdict.missing,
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
