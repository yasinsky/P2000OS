import { normalizeEvidenceText } from "./content";
import {
  CI_COMPLIANCE_TYPES,
  CI_TAXONOMY,
  type CiAnalysisOutput,
  type CiComplianceType,
  type CiEvidenceDetail,
  type CiOrganisationCategory,
} from "./types";

const evidenceClaimSchema = {
  type: "object",
  required: ["statement", "evidenceId", "excerpt"],
  additionalProperties: false,
  properties: {
    statement: { type: "string", minLength: 1, maxLength: 800 },
    evidenceId: { type: "string", minLength: 1, maxLength: 100 },
    excerpt: { type: "string", minLength: 1, maxLength: 1_000 },
  },
};

const sharedInsightProperties = {
  title: { type: "string", minLength: 1, maxLength: 180 },
  summary: { type: "string", minLength: 1, maxLength: 1_200 },
  categories: { type: "array", maxItems: 8, items: { type: "string" } },
  strategicImportance: { type: "number", minimum: 0, maximum: 100 },
  relevance: { type: "number", minimum: 0, maximum: 100 },
  confidence: { type: "number", minimum: 0, maximum: 100 },
  novelty: { type: "number", minimum: 0, maximum: 100 },
  evidenceQuality: { type: "number", minimum: 0, maximum: 100 },
  facts: { type: "array", maxItems: 10, items: evidenceClaimSchema },
  observations: { type: "array", maxItems: 10, items: { type: "string" } },
  assumptions: { type: "array", maxItems: 10, items: { type: "string" } },
  implications: { type: "array", maxItems: 10, items: { type: "string" } },
  risks: { type: "array", maxItems: 10, items: { type: "string" } },
  recommendedActions: { type: "array", maxItems: 10, items: { type: "string" } },
  rationale: { type: "string", minLength: 1, maxLength: 1_000 },
  evidenceRefs: {
    type: "array",
    minItems: 1,
    maxItems: 10,
    items: {
      type: "object",
      required: ["evidenceId", "excerpt", "claim"],
      additionalProperties: false,
      properties: {
        evidenceId: { type: "string" },
        excerpt: { type: "string", minLength: 1, maxLength: 1_000 },
        claim: { type: "string", minLength: 1, maxLength: 800 },
      },
    },
  },
};

const sharedRequiredInsightFields = [
  "title",
  "summary",
  "categories",
  "strategicImportance",
  "relevance",
  "confidence",
  "novelty",
  "evidenceQuality",
  "facts",
  "observations",
  "assumptions",
  "implications",
  "risks",
  "recommendedActions",
  "rationale",
  "evidenceRefs",
];

// Unknown governance values are returned as empty strings rather than null so the schema
// stays compatible with providers that reject nullable types in strict JSON-schema mode.
const governanceInsightProperties = {
  effectiveDate: { type: "string", maxLength: 60 },
  jurisdiction: { type: "string", maxLength: 200 },
  applicability: { type: "string", maxLength: 1_000 },
  complianceType: {
    type: "string",
    enum: CI_COMPLIANCE_TYPES.map(([slug]) => slug),
  },
  detectedLanguage: { type: "string", maxLength: 60 },
};

function buildAnalysisSchema(category: CiOrganisationCategory) {
  const governance = category === "industry_governance";
  return {
    type: "object",
    required: ["companyOverview", "insights"],
    additionalProperties: false,
    properties: {
      companyOverview: {
        type: "object",
        required: ["summary", "topFacts"],
        additionalProperties: false,
        properties: {
          summary: { type: "string", minLength: 1, maxLength: 2_000 },
          topFacts: { type: "array", maxItems: 10, items: evidenceClaimSchema },
        },
      },
      insights: {
        type: "array",
        maxItems: 5,
        items: {
          type: "object",
          required: governance
            ? [...sharedRequiredInsightFields, ...Object.keys(governanceInsightProperties)]
            : [...sharedRequiredInsightFields, "opportunities"],
          additionalProperties: false,
          properties: governance
            ? { ...sharedInsightProperties, ...governanceInsightProperties }
            : {
                ...sharedInsightProperties,
                opportunities: { type: "array", maxItems: 10, items: { type: "string" } },
              },
        },
      },
    },
  };
}

export const ciStructuredAnalysisSchema = buildAnalysisSchema("competitor");
export const ciGovernanceAnalysisSchema = buildAnalysisSchema("industry_governance");

function stringArray(value: unknown, max = 10) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, max)
    : [];
}

function optionalText(value: unknown, max: number) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function governanceFields(item: Record<string, unknown>) {
  const complianceType = CI_COMPLIANCE_TYPES.some(([slug]) => slug === item.complianceType)
    ? item.complianceType as CiComplianceType
    : null;
  if (!complianceType) return null;
  return {
    effectiveDate: optionalText(item.effectiveDate, 60),
    jurisdiction: optionalText(item.jurisdiction, 200),
    applicability: optionalText(item.applicability, 1_000),
    complianceType,
    detectedLanguage: optionalText(item.detectedLanguage, 60),
  };
}

export function validateStructuredAnalysisOutput(
  value: unknown,
  evidence: CiEvidenceDetail,
): CiAnalysisOutput | null {
  const governance = evidence.companyCategory === "industry_governance";
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  const overview = candidate.companyOverview as Record<string, unknown> | undefined;
  const insights = Array.isArray(candidate.insights) ? candidate.insights : null;
  if (!overview || typeof overview.summary !== "string" || !insights) return null;
  const taxonomy = new Set<string>(CI_TAXONOMY.map(([slug]) => slug));
  const validExcerpt = (excerpt: string) =>
    normalizeEvidenceText(evidence.normalizedContent)
      .toLowerCase()
      .includes(normalizeEvidenceText(excerpt).toLowerCase());
  const claims = (input: unknown) => {
    if (!Array.isArray(input)) return null;
    const result = input.slice(0, 10).map((item) => {
      if (!item || typeof item !== "object") return null;
      const claim = item as Record<string, unknown>;
      if (
        typeof claim.statement !== "string" ||
        claim.evidenceId !== evidence.id ||
        typeof claim.excerpt !== "string" ||
        !validExcerpt(claim.excerpt)
      ) {
        return null;
      }
      return {
        statement: claim.statement.trim(),
        evidenceId: evidence.id,
        excerpt: claim.excerpt.trim(),
      };
    });
    return result.every(Boolean)
      ? result as CiAnalysisOutput["companyOverview"]["topFacts"]
      : null;
  };
  const topFacts = claims(overview.topFacts);
  if (!topFacts) return null;
  const parsedInsights: CiAnalysisOutput["insights"] = [];
  for (const raw of insights.slice(0, 5)) {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const evidenceRefs = Array.isArray(item.evidenceRefs)
      ? item.evidenceRefs.slice(0, 10).map((rawRef) => {
          if (!rawRef || typeof rawRef !== "object") return null;
          const ref = rawRef as Record<string, unknown>;
          if (
            ref.evidenceId !== evidence.id ||
            typeof ref.excerpt !== "string" ||
            typeof ref.claim !== "string" ||
            !validExcerpt(ref.excerpt)
          ) {
            return null;
          }
          return {
            evidenceId: evidence.id,
            excerpt: ref.excerpt.trim(),
            claim: ref.claim.trim(),
          };
        })
      : null;
    const facts = claims(item.facts);
    const parsedGovernance = governance ? governanceFields(item) : null;
    if (
      typeof item.title !== "string" ||
      typeof item.summary !== "string" ||
      typeof item.rationale !== "string" ||
      (governance && !parsedGovernance) ||
      !facts ||
      !evidenceRefs ||
      evidenceRefs.length === 0 ||
      evidenceRefs.some((ref) => ref == null)
    ) {
      return null;
    }
    parsedInsights.push({
      title: item.title.trim(),
      summary: item.summary.trim(),
      categories: stringArray(item.categories, 8).filter((slug) => taxonomy.has(slug)),
      strategicImportance: Number(item.strategicImportance),
      relevance: Number(item.relevance),
      confidence: Number(item.confidence),
      novelty: Number(item.novelty),
      evidenceQuality: Number(item.evidenceQuality),
      facts,
      observations: stringArray(item.observations),
      assumptions: stringArray(item.assumptions),
      implications: stringArray(item.implications),
      risks: stringArray(item.risks),
      opportunities: governance ? [] : stringArray(item.opportunities),
      recommendedActions: stringArray(item.recommendedActions),
      rationale: item.rationale.trim(),
      evidenceRefs: evidenceRefs as CiAnalysisOutput["insights"][number]["evidenceRefs"],
      ...(parsedGovernance ? { governance: parsedGovernance } : {}),
    });
  }
  return {
    companyOverview: { summary: overview.summary.trim(), topFacts },
    insights: parsedInsights,
  };
}

export function buildEvidenceAnalysisTaskOptions(evidence: CiEvidenceDetail) {
  const schema = evidence.companyCategory === "industry_governance"
    ? ciGovernanceAnalysisSchema
    : ciStructuredAnalysisSchema;
  return {
    outputFormat: "structured" as const,
    outputSchema: schema,
    qualityTier: "high" as const,
    expectedOutputTokens: 3_200,
    latencyPreference: "background" as const,
    dataSensitivity: "public" as const,
    requiresJsonSchema: true,
    maxCostUsd: 0.25,
    maxLatencyMs: 240_000,
    retryPolicyOverride: {
      maxTotalAttempts: 3,
      maxAttemptsPerModel: 2,
      maxDistinctModels: 2,
      allowSameModelRetry: false,
      allowFallbackModel: true,
      allowQualityEscalation: false,
      allowRepairAttempt: true,
      preferFallbackOnTimeout: true,
      maxCumulativeLatencyMs: 240_000,
      maxAttemptLatencyMs: 120_000,
      minFallbackReserveMs: 120_000,
    },
    validation: {
      schema,
      requiredFields: ["companyOverview", "insights"],
      requireNonEmpty: true,
      customValidator: (output: unknown) => ({
        passed: validateStructuredAnalysisOutput(output, evidence) !== null,
        message: evidence.companyCategory === "industry_governance"
          ? "Output must use the stored evidence ID, exact source excerpts, valid scores, the controlled taxonomy, and a recognised compliance type."
          : "Output must use the stored evidence ID, exact source excerpts, valid scores, and the controlled taxonomy.",
      }),
    },
  };
}
