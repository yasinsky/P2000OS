export const CI_MODULE_ID = "competitor-intelligence";
export const CI_PIPELINE_VERSION = "1.0.0";
export const CI_ANALYSIS_VERSION = "1.0.0";
export const CI_ANALYSIS_SCHEMA_VERSION = "1.0.0";
export const CI_ANALYSIS_INSTRUCTION_VERSION = "1.0.0";

export const CI_TAXONOMY = [
  ["product", "Product"],
  ["pricing", "Pricing"],
  ["packaging", "Packaging"],
  ["positioning", "Positioning"],
  ["messaging", "Messaging"],
  ["audience", "Audience"],
  ["launch", "Launch"],
  ["partnership", "Partnership"],
  ["hiring", "Hiring"],
  ["leadership", "Leadership"],
  ["acquisition", "Acquisition"],
  ["funding", "Funding"],
  ["technology", "Technology"],
  ["security", "Security"],
  ["compliance", "Compliance"],
  ["customer-story", "Customer Story"],
  ["thought-leadership", "Thought Leadership"],
] as const;

export type CiTaxonomySlug = (typeof CI_TAXONOMY)[number][0];

export interface CiCompany {
  id: string;
  name: string;
  slug: string;
  legalEntities: string[];
  websiteUrl: string | null;
  productUrls: string[];
  socialUrls: string[];
  notes: string | null;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
}

export interface CiSource {
  id: string;
  companyId: string;
  companyName?: string;
  sourceType: string;
  label: string;
  url: string;
  canonicalUrl: string;
  enabled: boolean;
  cadenceHours: number;
  etag: string | null;
  lastModified: string | null;
  lastCheckedAt: string | null;
  nextDueAt: string | null;
  latestStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface CiEvidenceSummary {
  id: string;
  companyId: string;
  companyName: string;
  sourceId: string | null;
  versionNumber: number;
  title: string;
  originalUrl: string | null;
  canonicalUrl: string | null;
  mediaType: string;
  publishedAt: string | null;
  retrievedAt: string;
  normalizedHash: string;
  duplicateOfId: string | null;
  previousEvidenceId: string | null;
  processingStatus: string;
  categories: string[];
}

export interface CiEvidenceDetail extends CiEvidenceSummary {
  author: string | null;
  language: string | null;
  originalContent: string;
  normalizedContent: string;
  originalHash: string;
  metadata: Record<string, unknown>;
  sourceLabel: string | null;
  checks: Array<{
    id: string;
    status: string;
    checkedAt: string;
    httpStatus: number | null;
    finalUrl: string | null;
    errorCode: string | null;
  }>;
  stages: Array<{
    id: string;
    pipelineVersion: string;
    status: string;
    stages: Record<string, unknown>;
    errorCode: string | null;
    startedAt: string;
    completedAt: string | null;
  }>;
}

export interface CiInsight {
  id: string;
  companyId: string;
  companyName: string;
  analysisId: string;
  title: string;
  summary: string;
  facts: CiEvidenceClaim[];
  observations: string[];
  assumptions: string[];
  implications: string[];
  risks: string[];
  opportunities: string[];
  recommendedActions: string[];
  strategicImportance: number;
  relevance: number;
  confidence: number;
  novelty: number;
  recency: number;
  evidenceQuality: number;
  feedbackScore: number;
  finalScore: number;
  rankingPolicyVersion: string;
  categories: string[];
  rationale: string;
  status: "active" | "superseded" | "corrected" | "dismissed";
  version: number;
  generatedAt: string;
  evidence: Array<{
    id: string;
    title: string;
    excerpt: string;
    claim: string;
    originalUrl: string | null;
    publishedAt: string | null;
    retrievedAt: string;
  }>;
  providerId: string | null;
  modelId: string | null;
  policyVersion: string | null;
  taskId: string | null;
}

export interface CiBrief {
  id: string;
  companyId: string;
  companyName: string;
  title: string;
  contentMarkdown: string;
  version: number;
  status: "active" | "superseded";
  generatedAt: string;
  evidenceCount: number;
}

export interface CiEvidenceClaim {
  statement: string;
  evidenceId: string;
  excerpt: string;
}

export interface CiAnalysisOutput {
  companyOverview: {
    summary: string;
    topFacts: CiEvidenceClaim[];
  };
  insights: Array<{
    title: string;
    summary: string;
    categories: string[];
    strategicImportance: number;
    relevance: number;
    confidence: number;
    novelty: number;
    evidenceQuality: number;
    facts: CiEvidenceClaim[];
    observations: string[];
    assumptions: string[];
    implications: string[];
    risks: string[];
    opportunities: string[];
    recommendedActions: string[];
    rationale: string;
    evidenceRefs: Array<{
      evidenceId: string;
      excerpt: string;
      claim: string;
    }>;
  }>;
}

export class CiValidationError extends Error {
  constructor(
    message: string,
    readonly code = "VALIDATION_ERROR",
    readonly status = 400,
  ) {
    super(message);
    this.name = "CiValidationError";
  }
}
