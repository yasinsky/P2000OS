import { normalizeEvidenceText } from "./content";
import { CI_BUYING_STAGE_SLUGS, isBuyingStageSlug } from "./stage-prior";
import {
  CI_COMPLIANCE_TYPES,
  CI_TAXONOMY,
  type CiAnalysisOutput,
  type CiEvidenceDetail,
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

export const ciStructuredAnalysisSchema = {
  type: "object",
  required: ["companyOverview", "insights", "buyingStage"],
  additionalProperties: false,
  properties: {
    // Buying stage of the content (signals PRD). Constrained to the seeded slugs and cited
    // with an exact excerpt; null when the page does not address one stage.
    buyingStage: {
      anyOf: [
        {
          type: "object",
          required: ["slug", "confidence", "excerpt"],
          additionalProperties: false,
          properties: {
            slug: { type: "string", enum: [...CI_BUYING_STAGE_SLUGS] },
            confidence: { type: "number", minimum: 0, maximum: 100 },
            excerpt: { type: "string", minLength: 1, maxLength: 1_000 },
          },
        },
        { type: "null" },
      ],
    },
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
        required: [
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
          "opportunities",
          "recommendedActions",
          "rationale",
          "effectiveDate",
          "jurisdiction",
          "applicability",
          "complianceType",
          "detectedLanguage",
          "evidenceRefs",
        ],
        additionalProperties: false,
        properties: {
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
          opportunities: { type: "array", maxItems: 10, items: { type: "string" } },
          recommendedActions: { type: "array", maxItems: 10, items: { type: "string" } },
          rationale: { type: "string", minLength: 1, maxLength: 1_000 },
          effectiveDate: { type: ["string", "null"], maxLength: 40 },
          jurisdiction: { type: ["string", "null"], maxLength: 200 },
          applicability: { type: ["string", "null"], maxLength: 500 },
          complianceType: {
            type: ["string", "null"],
            enum: ["mandatory", "guidance", "consultation", "informational", null],
          },
          detectedLanguage: { type: ["string", "null"], maxLength: 40 },
          evidenceRefs: {
            type: "array",
            minItems: 1,
            maxItems: 10,
            items: {
              type: "object",
              required: ["evidenceId", "excerpt", "excerptEn", "claim"],
              additionalProperties: false,
              properties: {
                evidenceId: { type: "string" },
                excerpt: { type: "string", minLength: 1, maxLength: 1_000 },
                // English translation of the excerpt for non-English evidence; null for English.
                excerptEn: { type: ["string", "null"], maxLength: 1_000 },
                claim: { type: "string", minLength: 1, maxLength: 800 },
              },
            },
          },
        },
      },
    },
  },
} as const;

// Preserve the competitor contract; governance excludes commercial opportunities.
const governanceInsightProperties = { ...ciStructuredAnalysisSchema.properties.insights.items.properties };
Reflect.deleteProperty(governanceInsightProperties, "opportunities");
const { buyingStage: _buyingStage, ...governanceTopProperties } = ciStructuredAnalysisSchema.properties;
void _buyingStage;
export const ciGovernanceAnalysisSchema = {
  ...ciStructuredAnalysisSchema,
  // Governance evidence is not a buying-journey asset, so no stage is requested.
  required: ["companyOverview", "insights"] as unknown as typeof ciStructuredAnalysisSchema.required,
  properties: {
    ...governanceTopProperties,
    insights: {
      ...ciStructuredAnalysisSchema.properties.insights,
      items: {
        ...ciStructuredAnalysisSchema.properties.insights.items,
        required: ciStructuredAnalysisSchema.properties.insights.items.required.filter((field) => field !== "opportunities"),
        properties: {
          ...governanceInsightProperties,
          complianceType: { type: "string", enum: CI_COMPLIANCE_TYPES.map(([slug]) => slug) },
        },
      },
    },
  },
};

function stringArray(value: unknown, max = 10) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, max)
    : [];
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
            // The excerpt itself stays verbatim; only this translation is model text.
            excerptEn: typeof ref.excerptEn === "string" ? ref.excerptEn.trim().slice(0, 1_000) || null : null,
          };
        })
      : null;
    const facts = claims(item.facts);
    const complianceTypes: string[] = CI_COMPLIANCE_TYPES.map(([slug]) => slug);
    const nullableText = (value: unknown, max: number) =>
      typeof value === "string" ? value.trim().slice(0, max) || null : null;
    if (
      typeof item.title !== "string" ||
      typeof item.summary !== "string" ||
      typeof item.rationale !== "string" ||
      (governance && !complianceTypes.includes(item.complianceType as string)) ||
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
      effectiveDate: nullableText(item.effectiveDate, 40),
      jurisdiction: nullableText(item.jurisdiction, 200),
      applicability: nullableText(item.applicability, 500),
      complianceType: complianceTypes.includes(item.complianceType as string)
        ? item.complianceType as CiAnalysisOutput["insights"][number]["complianceType"]
        : null,
      detectedLanguage: nullableText(item.detectedLanguage, 40),
      evidenceRefs: evidenceRefs as CiAnalysisOutput["insights"][number]["evidenceRefs"],
    });
  }
  // Stage is advisory: an unknown slug or an excerpt that is not in the evidence drops the
  // stage only, so a good analysis is never lost to a bad stage.
  const rawStage = governance ? null : candidate.buyingStage as Record<string, unknown> | null | undefined;
  const buyingStage = rawStage && typeof rawStage === "object" &&
    isBuyingStageSlug(rawStage.slug) &&
    typeof rawStage.excerpt === "string" && validExcerpt(rawStage.excerpt) &&
    Number.isFinite(Number(rawStage.confidence))
    ? {
        slug: rawStage.slug,
        confidence: Math.min(100, Math.max(0, Number(rawStage.confidence))),
        excerpt: rawStage.excerpt.trim(),
      }
    : null;
  return {
    companyOverview: { summary: overview.summary.trim(), topFacts },
    insights: parsedInsights,
    buyingStage,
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
        message:
          "Output must use the stored evidence ID, exact source excerpts, valid scores, and the controlled taxonomy.",
      }),
    },
  };
}
