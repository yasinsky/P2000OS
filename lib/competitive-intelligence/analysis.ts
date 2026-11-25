import type { AiReasoningRouter } from "../ai-routing/router";
import { getServerAiRouter } from "../ai-routing/service";
import { classifyEvidenceText, normalizeEvidenceText } from "./content";
import { getCiRepository, type D1CompetitiveIntelligenceRepository } from "./repository";
import { rankInsight } from "./ranking";
import { recordEvidenceStage } from "./stage-classification";
import {
  buildEvidenceAnalysisTaskOptions,
  validateStructuredAnalysisOutput,
} from "./analysis-output";
import {
  CI_ANALYSIS_INSTRUCTION_VERSION,
  CI_ANALYSIS_SCHEMA_VERSION,
  CI_ANALYSIS_VERSION,
  CI_GOVERNANCE_ANALYSIS_INSTRUCTION_VERSION,
  CI_GOVERNANCE_ANALYSIS_SCHEMA_VERSION,
  CI_MODULE_ID,
  CI_PIPELINE_VERSION,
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

export const ciAnalysisOutputSchema = {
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
          "evidenceRefs",
        ],
        additionalProperties: false,
        properties: {
          title: { type: "string", minLength: 1, maxLength: 180 },
          summary: { type: "string", minLength: 1, maxLength: 1_200 },
          categories: {
            type: "array",
            maxItems: 8,
            items: { type: "string" },
          },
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

function stringArray(value: unknown, max = 10) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, max)
    : [];
}

export function validateAnalysisOutput(
  value: unknown,
  evidence: CiEvidenceDetail,
): CiAnalysisOutput | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  const overview = candidate.companyOverview as Record<string, unknown> | undefined;
  const insights = Array.isArray(candidate.insights) ? candidate.insights : null;
  if (!overview || typeof overview.summary !== "string" || !insights) return null;
  const taxonomy = new Set(CI_TAXONOMY.map(([slug]) => slug));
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
    return result.every(Boolean) ? result as CiAnalysisOutput["companyOverview"]["topFacts"] : null;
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
    if (
      typeof item.title !== "string" ||
      typeof item.summary !== "string" ||
      typeof item.rationale !== "string" ||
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
      categories: stringArray(item.categories, 8).filter((slug) => taxonomy.has(slug as never)),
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
      opportunities: stringArray(item.opportunities),
      recommendedActions: stringArray(item.recommendedActions),
      rationale: item.rationale.trim(),
      effectiveDate: null,
      jurisdiction: null,
      applicability: null,
      complianceType: null,
      detectedLanguage: null,
      evidenceRefs: evidenceRefs as CiAnalysisOutput["insights"][number]["evidenceRefs"],
    });
  }
  return {
    companyOverview: { summary: overview.summary.trim(), topFacts },
    insights: parsedInsights,
  };
}

export async function processEvidence(
  evidenceId: string,
  dependencies: {
    repository?: D1CompetitiveIntelligenceRepository;
    router?: AiReasoningRouter;
    now?: () => Date;
    id?: () => string;
  } = {},
) {
  const repository = dependencies.repository ?? getCiRepository();
  const router = dependencies.router ?? getServerAiRouter();
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const evidence = await repository.getEvidence(evidenceId);
  if (!evidence || evidence.archivedAt) throw new Error("Evidence not found");
  const company = await repository.getCompany(evidence.companyId);
  evidence.companyCategory = company?.category ?? evidence.companyCategory ?? "competitor";
  const isGovernance = evidence.companyCategory === "industry_governance";
  const instructionVersion = isGovernance ? CI_GOVERNANCE_ANALYSIS_INSTRUCTION_VERSION : CI_ANALYSIS_INSTRUCTION_VERSION;
  const schemaVersion = isGovernance ? CI_GOVERNANCE_ANALYSIS_SCHEMA_VERSION : CI_ANALYSIS_SCHEMA_VERSION;
  const startedAt = now().toISOString();
  const classifications = classifyEvidenceText(evidence.normalizedContent);
  await repository.replaceDeterministicClassifications(
    evidence.id,
    classifications,
    id,
  );
  // The deterministic stage prior classifies even when no model is available.
  const classifyStage = !isGovernance && repository.signals;
  if (classifyStage) {
    await recordEvidenceStage(repository.signals, {
      evidenceId: evidence.id,
      url: evidence.canonicalUrl ?? evidence.originalUrl,
      title: evidence.title,
      id,
      now,
    }).catch(() => null);
  }
  const taskId = id();
  const workflowId = `ci-evidence-${evidence.id}`;
  const result = await router.execute<
    Record<string, unknown>,
    CiAnalysisOutput
  >({
    taskId,
    projectId: "pmm-os",
    moduleId: CI_MODULE_ID,
    workflowId,
    workflowContext: {
      workflowId,
      stepName: "evidence-analysis",
      stepNumber: 1,
      totalExpectedSteps: 1,
      workflowCostLimitUsd: 0.25,
    },
    taskKind: "research_synthesis",
    input: {
      company: evidence.companyName,
      organisationCategory: evidence.companyCategory,
      evidence: {
        id: evidence.id,
        title: evidence.title,
        url: evidence.originalUrl,
        publishedAt: evidence.publishedAt,
        retrievedAt: evidence.retrievedAt,
        categories: classifications.map((item) => item.slug),
        officialSource: evidence.isOfficialSource,
        text: evidence.normalizedContent,
      },
      allowedTaxonomy: CI_TAXONOMY.map(([slug, label]) => ({ slug, label })),
    },
    instructions: isGovernance
      ? [
          "Analyze this single public industry-governance evidence item (a regulator, standards body, or industry association update) for a product marketing team tracking compliance-relevant change.",
          "Do not generate opportunities or use commercial or competitive-positioning framing. Report compliance obligations, deadlines, and consequences. The strategicImportance score measures compliance impact for ranking only.",
          "For each insight, populate effectiveDate, jurisdiction, and applicability (who or what this affects) only when supported by the evidence; otherwise use null. Classify complianceType as mandatory, guidance, consultation, or informational; do not infer a binding obligation from informational material.",
          "Report the source language in detectedLanguage using its English name. Write analysis in English, but copy evidence excerpts exactly in the original source language. When the evidence is not English, set excerptEn on each evidence reference to an English translation of its excerpt; otherwise set excerptEn to null.",
          "Separate verified facts, observations, assumptions, implications, risks, and recommended actions.",
          "Create only meaningful, unique insights. It is valid to return an empty insights array.",
          "Every fact and insight must reference the supplied evidence ID and copy a short exact excerpt from the supplied text.",
          "Use only allowed taxonomy slugs. Scores must be integers from 0 to 100.",
          "Provide concise user-facing rationale, never hidden reasoning or chain-of-thought.",
        ].join(" ")
      : [
          "Analyze this single public competitor evidence item for a product marketing team.",
          "Separate verified facts, observations, assumptions, implications, risks, opportunities, and recommended actions.",
          "Create only meaningful, unique insights. It is valid to return an empty insights array.",
          "Every fact and insight must reference the supplied evidence ID and copy a short exact excerpt from the supplied text.",
          "Use only allowed taxonomy slugs. Scores must be integers from 0 to 100.",
          "Also set buyingStage to the one stage of the buyer's journey this page addresses: problem_identification, solution_exploration, requirements_building, supplier_selection, validation_consensus, purchase_onboarding, adoption_use, or renewal_expansion, with a 0-to-100 confidence and an exact excerpt from the supplied text that shows it. Set buyingStage to null when the page does not clearly address one stage.",
          "Set effectiveDate, jurisdiction, applicability, and complianceType to null — they only apply to industry-governance evidence. Set detectedLanguage to null unless the evidence is written in a language other than English, in which case name that language but still write your entire analysis in English. In that case also set excerptEn on each evidence reference to an English translation of its excerpt (the excerpt itself stays exactly as in the source); otherwise set excerptEn to null.",
          "Provide concise user-facing rationale, never hidden reasoning or chain-of-thought.",
        ].join(" "),
    ...buildEvidenceAnalysisTaskOptions(evidence),
    metadata: {
      evidence_id: evidence.id,
      instruction_version: instructionVersion,
      schema_version: schemaVersion,
    },
  });

  const version = await repository.nextAnalysisVersion(evidence.id);
  const supersedesId = await repository.latestAnalysisForEvidence(evidence.id);
  const generatedAt = now().toISOString();
  const parsed =
    result.status === "completed" || result.status === "completed_with_warnings"
      ? validateStructuredAnalysisOutput(result.output, evidence)
      : null;
  const analysisId = id();

  if (!parsed) {
    const unresolvedReason =
      result.status === "completed" || result.status === "completed_with_warnings"
        ? "The AI output did not pass deterministic evidence-reference validation."
        : result.unresolvedReason ?? "AI analysis is not configured or could not complete.";
    await repository.insertAnalysis({
      id: analysisId,
      companyId: evidence.companyId,
      evidenceId: evidence.id,
      taskId: result.taskId,
      feedbackToken: result.feedbackToken ?? null,
      version,
      status: "unresolved",
      output: {},
      confidence: 0,
      instructionVersion,
      schemaVersion,
      analysisVersion: CI_ANALYSIS_VERSION,
      policyVersion: result.routing.policyVersion,
      providerId: result.selectedProviderId ?? null,
      modelId: result.selectedModelId ?? null,
      unresolvedReason,
      supersedesId,
      generatedAt,
    });
    await repository.insertProcessingRun({
      id: id(),
      evidenceId: evidence.id,
      pipelineVersion: CI_PIPELINE_VERSION,
      status: "unresolved",
      stages: {
        extraction: "completed",
        cleaning: "completed",
        hashing: "completed",
        classification: "completed",
        aiAnalysis: "unresolved",
        classifications: classifications.map((item) => item.slug),
      },
      errorCode: result.failureCode ?? "OUTPUT_EVIDENCE_VALIDATION_FAILED",
      aiTaskId: result.taskId,
      startedAt,
      completedAt: generatedAt,
    });
    return {
      status: "unresolved" as const,
      analysisId,
      insightIds: [],
      failureCode: result.failureCode ?? "OUTPUT_EVIDENCE_VALIDATION_FAILED",
      unresolvedReason,
      attemptCount: result.attempts.length,
      policyVersion: result.routing.policyVersion,
    };
  }

  const confidence = parsed.insights.length
    ? parsed.insights.reduce((sum, insight) => sum + insight.confidence, 0) /
      parsed.insights.length
    : 100;
  await repository.insertAnalysis({
    id: analysisId,
    companyId: evidence.companyId,
    evidenceId: evidence.id,
    taskId: result.taskId,
    feedbackToken: result.feedbackToken ?? null,
    version,
    status: "completed",
    output: parsed,
    confidence,
    instructionVersion,
    schemaVersion,
    analysisVersion: CI_ANALYSIS_VERSION,
    policyVersion: result.routing.policyVersion,
    providerId: result.selectedProviderId ?? null,
    modelId: result.selectedModelId ?? null,
    unresolvedReason: null,
    supersedesId,
    generatedAt,
  });
  if (classifyStage) {
    await recordEvidenceStage(repository.signals, {
      evidenceId: evidence.id,
      url: evidence.canonicalUrl ?? evidence.originalUrl,
      title: evidence.title,
      ai: parsed.buyingStage ?? null,
      id,
      now,
    }).catch(() => null);
  }
  await repository.supersedeInsightsForEvidence(evidence.id);
  const insightIds: string[] = [];
  // Corroboration: the most pages that carry any accepted signal this evidence supports.
  const occurrenceCount = classifyStage
    ? await repository.signals.maxSignalOccurrencesForEvidence(evidence.id).catch(() => 1)
    : 1;
  for (const insight of parsed.insights) {
    const ranking = rankInsight({
      strategicImportance: insight.strategicImportance,
      relevance: insight.relevance,
      confidence: insight.confidence,
      evidenceQuality: insight.evidenceQuality,
      novelty: insight.novelty,
      publishedAt: evidence.publishedAt,
      retrievedAt: evidence.retrievedAt,
      feedback: 50,
      occurrenceCount,
    }, now());
    if (ranking.finalScore < 35) continue;
    const insightId = id();
    insightIds.push(insightId);
    await repository.insertInsight({
      id: insightId,
      companyId: evidence.companyId,
      analysisId,
      title: insight.title,
      summary: insight.summary,
      facts: insight.facts,
      observations: insight.observations,
      assumptions: insight.assumptions,
      implications: insight.implications,
      risks: insight.risks,
      opportunities: insight.opportunities,
      recommendedActions: insight.recommendedActions,
      strategicImportance: ranking.strategicImportance,
      relevance: ranking.relevance,
      confidence: ranking.confidence,
      novelty: ranking.novelty,
      recency: ranking.recency,
      evidenceQuality: ranking.evidenceQuality,
      feedbackScore: ranking.feedback,
      finalScore: ranking.finalScore,
      rankingPolicyVersion: ranking.policyVersion,
      categories: insight.categories,
      rationale: insight.rationale,
      effectiveDate: insight.effectiveDate,
      jurisdiction: insight.jurisdiction,
      applicability: insight.applicability,
      complianceType: insight.complianceType,
      detectedLanguage: insight.detectedLanguage,
      generatedAt,
      evidence: insight.evidenceRefs,
    });
  }
  await repository.insertProcessingRun({
    id: id(),
    evidenceId: evidence.id,
    pipelineVersion: CI_PIPELINE_VERSION,
    status: "completed",
    stages: {
      extraction: "completed",
      cleaning: "completed",
      hashing: "completed",
      classification: "completed",
      aiAnalysis: "completed",
      ranking: "completed",
      classifications: classifications.map((item) => item.slug),
      insightCount: insightIds.length,
    },
    errorCode: null,
    aiTaskId: result.taskId,
    startedAt,
    completedAt: generatedAt,
  });
  return {
    status: "completed" as const,
    analysisId,
    insightIds,
    attemptCount: result.attempts.length,
    policyVersion: result.routing.policyVersion,
  };
}
