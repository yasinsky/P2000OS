export const CI_MODULE_ID = "competitor-intelligence";
export const CI_PIPELINE_VERSION = "2.0.0";
export const CI_ANALYSIS_VERSION = "2.0.0";
export const CI_ANALYSIS_SCHEMA_VERSION = "1.2.0";
export const CI_ANALYSIS_INSTRUCTION_VERSION = "1.2.0";
export const CI_GOVERNANCE_ANALYSIS_SCHEMA_VERSION = "1.2.0";
export const CI_GOVERNANCE_ANALYSIS_INSTRUCTION_VERSION = "1.2.0";

export const CI_COMPLIANCE_TYPES = [
  ["mandatory", "Mandatory"],
  ["guidance", "Guidance"],
  ["consultation", "Consultation"],
  ["informational", "Informational"],
] as const;
export type CiComplianceType = (typeof CI_COMPLIANCE_TYPES)[number][0];
export const CI_PROFILE_SCAN_VERSION = "2.2.0";
export const CI_PROFILE_SCAN_SCHEMA_VERSION = "1.3.0";
export const CI_PROFILE_SCAN_INSTRUCTION_VERSION = "1.1.0";
export const CI_PROFILE_PROPOSAL_VERSION = "1.0.0";
export const CI_PROFILE_PROPOSAL_SCHEMA_VERSION = "1.2.0";
export const CI_PROFILE_PROPOSAL_INSTRUCTION_VERSION = "1.0.0";

export const CI_SOURCE_CLASSES = [
  "corporate_website",
  "product_pages",
  "product_documentation",
  "blog",
  "release_notes",
  "newsroom",
  "press_release_service",
  "linkedin",
  "youtube",
  "podcast_transcript",
  "business_database",
  "web_archive",
  "public_newsletter",
  "event_website",
  "review_site",
  "support_site",
  "careers",
] as const;

export type CiSourceClass = (typeof CI_SOURCE_CLASSES)[number];
export type CiOperationState =
  | "queued"
  | "running"
  | "awaiting_review"
  | "partially_succeeded"
  | "succeeded"
  | "blocked"
  | "unresolved"
  | "failed"
  | "stale";

export interface CiOperation {
  id: string;
  operationType: string;
  parentOperationId: string | null;
  correlationKey: string | null;
  retryOfId: string | null;
  companyId: string | null;
  companyName: string | null;
  companyStatus?: "active" | "archived" | null;
  sourceId: string | null;
  evidenceId: string | null;
  scanId: string | null;
  analysisId: string | null;
  proposalId: string | null;
  briefId: string | null;
  state: CiOperationState;
  stage: string;
  completedUnits: number;
  totalUnits: number | null;
  message: string;
  safeErrorCode: string | null;
  retryable: boolean;
  attemptCount: number;
  initiator: string;
  createdAt: string;
  startedAt: string | null;
  heartbeatAt: string | null;
  completedAt: string | null;
  resultRoute: string | null;
  resolvedByOperationId: string | null;
}

export interface CiOperationalIssue {
  id: string;
  fingerprint: string;
  issueType: "source" | "scan" | "analysis" | "profile_extraction" | string;
  companyId: string | null;
  companyName: string | null;
  sourceId: string | null;
  evidenceId: string | null;
  scanId: string | null;
  analysisId: string | null;
  proposalId: string | null;
  stage: string;
  safeErrorCode: string;
  status: "open" | "resolved" | "acknowledged";
  occurrenceCount: number;
  preservedWork: string;
  failedWork: string;
  retryability: string;
  primaryAction: string;
  primaryActionRoute: string;
  alternativeActions: Array<{ label: string; route?: string; action?: string }>;
  firstSeenAt: string;
  lastSeenAt: string;
  lastOperationId: string | null;
  resolvedAt: string | null;
  resolvedByOperationId: string | null;
  resolutionSummary: string | null;
  events: Array<{
    id: string;
    operationId: string | null;
    occurredAt: string;
    stage: string;
    safeErrorCode: string;
    canonicalUrl: string | null;
    safeDetails: Record<string, unknown>;
  }>;
  resolutions: Array<{
    id: string;
    chosenAction: string;
    outcome: string;
    userReason: string | null;
    createdAt: string;
  }>;
}

export const CI_EVIDENCE_LIBRARY_TAXONOMY = [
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

export const CI_TAXONOMY = [
  ...CI_EVIDENCE_LIBRARY_TAXONOMY,
  ["publication", "Publication"],
  ["standards-guidance", "Standards & Guidance"],
  ["consultation", "Consultation"],
  ["regulatory-announcement", "Regulatory Announcement"],
  ["affiliation", "Affiliation"],
  ["related-entity", "Related Body"],
  ["event-deadline", "Event or Deadline"],
] as const;

export type CiTaxonomySlug = (typeof CI_TAXONOMY)[number][0];

export const CI_ORGANISATION_CATEGORIES = [
  ["competitor", "Competitors"],
  ["industry_governance", "Industry governance"],
] as const;

export type CiOrganisationCategory =
  (typeof CI_ORGANISATION_CATEGORIES)[number][0];

export interface CiOrganisationRelationship {
  name: string;
  relationshipType: string;
  officialUrl: string | null;
  sourceUrl: string;
  checkedAt: string;
  verificationState: "verified" | "needs_review";
  confidence: number | null;
}

export interface CiOrganisationUpdateSource {
  label: string;
  sourceType: string;
  url: string;
  checkedAt: string;
}

export const CI_DATA_SOURCE_TYPES = [
  ["website", "Website"],
  ["linkedin", "LinkedIn"],
  ["instagram", "Instagram"],
  ["other", "Other"],
] as const;
export type CiDataSourceType = (typeof CI_DATA_SOURCE_TYPES)[number][0];
export interface CiDataSource {
  type: CiDataSourceType;
  url: string;
}

export interface CiCompany {
  id: string;
  name: string;
  slug: string;
  legalEntities: string[];
  /** Other names the company is known by (a brand it has since renamed, a product line). Attributed to it like its own name. */
  aliases: string[];
  /** Other domains it owns (the old brand's site). Pages on them count as its own, like pages on its website. */
  ownedDomains: string[];
  /** Other organisations share this company's name, so a match by name alone is not enough to say something is about it. */
  nameShared?: boolean;
  websiteUrl: string | null;
  productUrls: string[];
  socialUrls: string[];
  notes: string | null;
  status: "active" | "archived";
  category: CiOrganisationCategory;
  websiteValidatedAt: string | null;
  logoUrl: string | null;
  logoSource: "automatic" | "manual" | null;
  logoUpdatedAt: string | null;
  recognitionState: "unvalidated" | "legacy" | "confirmed" | "failed";
  scanState: "unscanned" | "scanning" | "active" | "failed";
  organisationType: string | null;
  relationships: CiOrganisationRelationship[];
  updateSources: CiOrganisationUpdateSource[];
  /** Typed places to collect from or reference; derived from the URL lists until first edited. */
  dataSources: CiDataSource[];
  // Profile fields a user has explicitly accepted/edited at least once; future scans
  // may only propose an overwrite here when the evidence is a correction/contradiction.
  validatedFields: CiCompanyProfileField[];
  /** Your own company: the reference in matrices and the "Competitors only" scope. At most one. */
  isSelf: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CiCompanyPortfolioSummary extends CiCompany {
  sourceCount: number;
  evidenceCount: number;
  latestSuccessfulUpdateAt: string | null;
  evidenceCategoryCounts: Partial<Record<CiTaxonomySlug, number>>;
}

export const CI_REJECTION_REASONS = [
  ["factually_wrong", "Factually wrong"],
  ["contradicted_by_new_evidence", "Contradicted by new evidence"],
  ["irrelevant", "Irrelevant"],
  ["insignificant", "Insignificant"],
  ["duplicate", "Duplicate of existing information"],
  ["outdated", "Outdated"],
  ["other", "Other"],
] as const;

export type CiRejectionReason = (typeof CI_REJECTION_REASONS)[number][0];

export type CiSuggestionMergeMode = "add" | "overwrite";

/** One reviewer decision on a queued item; the list shape every review kind submits. */
export type CiReviewDecision = "accept" | "edit" | "reject";
export interface CiReviewDecisionEntry {
  itemId: string;
  decision: CiReviewDecision;
  editedValue?: string;
  /** Event review only: source-supported date/precision and controlled type corrections. */
  editedEvent?: { eventDate: string; datePrecision: "day" | "month"; eventType: string };
  reasonCode?: string;
  mergeMode?: CiSuggestionMergeMode;
  /** Signals only: "same" confirms a proposed match (adds an occurrence), "update" is the same signal with the new detail written into it, anything else keeps a new signal. */
  matchDecision?: "same" | "new" | "update";
}
export type CiReviewDecisionList = CiReviewDecisionEntry[];

/** Review states for events, signals and trends (plan section 2.4). */
export type CiCandidateReviewState = "proposed" | "accepted" | "edited" | "rejected";

interface CiReviewCandidateBase {
  id: string;
  companyId: string;
  status: CiCandidateReviewState;
  confidence: number;
  rationale: string;
  evidenceReferences: CiCompanySuggestionEvidence[];
  createdAt: string;
}

/** An extracted event awaiting review (timeline PRD, migration 0030). */
export interface CiEventCandidate extends CiReviewCandidateBase {
  eventDate: string;
  datePrecision: "day" | "month";
  eventType: string;
  description: string;
  context: string | null;
  /** "update": a similar event is already stored, earlier or later in time. */
  relation?: "new" | "update" | null;
  relatedEventId?: string | null;
}

/** An extracted signal awaiting review (signals PRD, migration 0031). */
export interface CiSignalCandidate extends CiReviewCandidateBase {
  statement: string;
  claimType: 1 | 2 | 3 | 4;
  relations: Array<{ relationType: string; value: string; refId?: string | null }>;
  matchesSignalId?: string | null;
  /** The accepted signal's statement, so the reviewer can compare. */
  matchesStatement?: string | null;
}

/** One extraction run's candidates, reviewed as a set like a profile scan. */
export interface CiReviewCandidateSet<TItem extends CiReviewCandidateBase> {
  id: string;
  companyId: string;
  operationId: string | null;
  status: "pending_review" | "completed" | "failed" | "unresolved";
  createdAt: string;
  items: TItem[];
}
export type CiEventCandidateSet = CiReviewCandidateSet<CiEventCandidate>;
export type CiSignalCandidateSet = CiReviewCandidateSet<CiSignalCandidate>;

export type CiCompanyProfile = Pick<
  CiCompany,
  "name" | "websiteUrl" | "legalEntities" | "productUrls" | "socialUrls" | "notes"
>;

export type CiCompanyProfileField = keyof CiCompanyProfile;
export type CiProfileScanTrigger = "initial" | "manual" | "bulk";
export type CiProfileScanStatus =
  | "collecting"
  | "analyzing"
  | "pending_review"
  | "completed"
  | "unresolved"
  | "failed";
export type CiSuggestionStatus =
  | "pending"
  | "accepted"
  | "edited"
  | "rejected"
  | "applied";

export interface CiCompanySuggestionEvidence {
  evidenceId: string;
  excerpt: string;
  claim: string;
  sourceUrl: string;
}

export interface CiCompanyFieldSuggestion {
  id: string;
  scanId: string | null;
  proposalRunId: string | null;
  companyId: string;
  fieldName: CiCompanyProfileField;
  operation: "fill" | "add" | "replace";
  suggestedValue: string | string[];
  confidence: number;
  rationale: string;
  evidenceReferences: CiCompanySuggestionEvidence[];
  status: CiSuggestionStatus;
  rejectionReason: CiRejectionReason | null;
  reviewedAt: string | null;
  appliedAt: string | null;
  createdAt: string;
}

export interface CiCompanyKnowledgeCandidate {
  id: string;
  scanId: string;
  companyId: string;
  topic: CiTaxonomySlug;
  statement: string;
  confidence: number;
  rationale: string;
  evidenceReferences: CiCompanySuggestionEvidence[];
  status: CiSuggestionStatus;
  rejectionReason: CiRejectionReason | null;
  reviewedAt: string | null;
  appliedAt: string | null;
  createdAt: string;
}

export interface CiCompanyKnowledgeSource extends CiCompanySuggestionEvidence {
  id: string;
  knowledgeItemId: string;
  createdAt: string;
}

export interface CiCompanyKnowledgeItem {
  id: string;
  companyId: string;
  topic: CiTaxonomySlug;
  statement: string;
  confidence: number;
  originScanId: string;
  originCandidateId: string;
  createdAt: string;
  updatedAt: string;
  /** Your call on a competitor's item: direct, background or noise. */
  relevance: string | null;
  relevanceSource: string | null;
  sources: CiCompanyKnowledgeSource[];
}

export interface CiCompanyProfileScan {
  id: string;
  companyId: string;
  trigger: CiProfileScanTrigger;
  status: CiProfileScanStatus;
  companyUpdatedAt: string;
  taskId: string | null;
  feedbackToken: string | null;
  providerId: string | null;
  modelId: string | null;
  policyVersion: string | null;
  instructionVersion: string;
  schemaVersion: string;
  scanVersion: string;
  safeErrorCode: string | null;
  unresolvedReason: string | null;
  reviewOutcome: string | null;
  startedAt: string;
  completedAt: string | null;
  researchTopics?: string[];
  evidence: Array<{
    evidenceId: string | null;
    canonicalUrl: string;
    collectionStatus: string;
    errorCode: string | null;
  }>;
  suggestions: CiCompanyFieldSuggestion[];
  knowledgeCandidates?: CiCompanyKnowledgeCandidate[];
}

export interface CiCompanyProfileRevision {
  id: string;
  companyId: string;
  source: "manual" | "scan" | "evidence_proposal";
  scanId: string | null;
  proposalRunId: string | null;
  beforeProfile: CiCompanyProfile;
  afterProfile: CiCompanyProfile;
  createdAt: string;
}

export interface CiSource {
  id: string;
  companyId: string;
  companyName?: string;
  companyStatus?: CiCompany["status"];
  sourceType: string;
  label: string;
  url: string;
  canonicalUrl: string;
  enabled: boolean;
  isOfficialSource: boolean;
  cadenceHours: number;
  etag: string | null;
  lastModified: string | null;
  lastCheckedAt: string | null;
  nextDueAt: string | null;
  latestStatus: string;
  enabledBeforeArchive: boolean | null;
  statusBeforeArchive: string | null;
  /** Source register (framework D1): recorded default grade code such as "C2"; null for older rows. */
  reliabilityGrade: string | null;
  /** A person's manual grade; wins over the default when set. */
  gradeOverride: string | null;
  registerNote: string | null;
  monitoringState: CiSourceMonitoringState;
  createdAt: string;
  updatedAt: string;
}

export const CI_SOURCE_MONITORING_STATES = [
  "monitor",
  "collect_once",
  "ignore",
  "needs_manual_access",
  "blocked",
] as const;
export type CiSourceMonitoringState = (typeof CI_SOURCE_MONITORING_STATES)[number];

export interface CiEvidenceSummary {
  id: string;
  /** Set when the evidence is dismissed; archived evidence is excluded from all analysis. */
  archivedAt?: string | null;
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
  isOfficialSource: boolean;
  companyStatus?: CiCompany["status"];
  reviewedAt?: string | null;
  profileLinkedAt?: string | null;
}

export interface CiScanManifestEntry {
  id: string;
  scanId: string;
  requestedUrl: string;
  finalUrl: string | null;
  aliases: string[];
  sourceClass: CiSourceClass;
  accessMode:
    | "collectable"
    | "indexed_only"
    | "adapter_required"
    | "manual_required"
    | "blocked_unsupported";
  decision: "monitor" | "collect_once" | "ignore" | "needs_manual_access";
  score: Record<string, number>;
  collectionStatus: string;
  safeErrorCode: string | null;
  evidenceId: string | null;
  createdAt: string;
}

export interface CiProfileProposalRun {
  id: string;
  operationId: string;
  companyId: string;
  evidenceId: string;
  annotationId: string | null;
  userContext: string | null;
  companyUpdatedAt: string;
  version: number;
  status: "running" | "pending_review" | "completed" | "unresolved" | "failed";
  taskId: string | null;
  feedbackToken: string | null;
  providerId: string | null;
  modelId: string | null;
  policyVersion: string | null;
  instructionVersion: string;
  schemaVersion: string;
  safeErrorCode: string | null;
  unresolvedReason: string | null;
  reviewOutcome: string | null;
  createdAt: string;
  completedAt: string | null;
  suggestions: CiCompanyFieldSuggestion[];
}

export interface CiEvidenceDetail extends CiEvidenceSummary {
  companyCategory?: CiOrganisationCategory;
  author: string | null;
  language: string | null;
  originalContent: string;
  normalizedContent: string;
  originalHash: string;
  metadata: Record<string, unknown>;
  sourceLabel: string | null;
  aliases: Array<{ requestedUrl: string; finalUrl: string; scanId: string | null }>;
  archiveProvenance: {
    originalTargetUrl: string;
    snapshotUrl: string;
    archiveHost: string;
    snapshotAt: string | null;
    retrievedAt: string;
    initiatedBy: string;
  } | null;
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
  companyCategory?: CiOrganisationCategory;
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
  effectiveDate: string | null;
  jurisdiction: string | null;
  applicability: string | null;
  complianceType: CiComplianceType | null;
  detectedLanguage: string | null;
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
  /** Frozen generation-time gate. Null/absent legacy snapshots are unverified, not ready. */
  readiness?: CiBriefReadiness | null;
}

export interface CiBriefReadiness {
  status: "ready" | "insufficient";
  distinctEvidenceCount: number;
  recentEvidenceCount: number;
  officialEvidenceCount: number;
  insightCount: number;
  missing: string[];
}

export interface CiEvidenceClaim {
  statement: string;
  evidenceId: string;
  excerpt: string;
}

export interface CiAnalysisOutput {
  /** Buying stage the content addresses, or null (signals PRD). Absent on analyses stored before schema 1.1.0. */
  buyingStage?: { slug: string; confidence: number; excerpt: string } | null;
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
    effectiveDate: string | null;
    jurisdiction: string | null;
    applicability: string | null;
    complianceType: CiComplianceType | null;
    detectedLanguage: string | null;
    evidenceRefs: Array<{
      evidenceId: string;
      excerpt: string;
      /** English machine translation of the excerpt when the evidence is not English. */
      excerptEn?: string | null;
      claim: string;
    }>;
  }>;
}

export class CiValidationError extends Error {
  constructor(
    message: string,
    readonly code = "VALIDATION_ERROR",
    readonly status = 400,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CiValidationError";
  }
}

export const CI_REVIEW_STATUSES = [
  ["new", "New"],
  ["under_review", "Under review"],
  ["assessed", "Assessed"],
  ["archived", "Archived"],
] as const;
export type CiReviewStatus = (typeof CI_REVIEW_STATUSES)[number][0];

export const CI_IMPACTS = [
  ["high", "High"],
  ["medium", "Medium"],
  ["low", "Low"],
] as const;
export type CiImpact = (typeof CI_IMPACTS)[number][0];

/** A regulatory or standards update: one governance evidence item with its latest insight, if any. */
export interface CiGovernanceUpdate {
  evidenceId: string;
  companyId: string;
  companyName: string;
  title: string;
  publishedAt: string | null;
  retrievedAt: string;
  originalUrl: string | null;
  sourceLabel: string | null;
  isOfficialSource: boolean;
  reviewStatus: CiReviewStatus;
  impact: CiImpact | null;
  insightId: string | null;
  summary: string | null;
  effectiveDate: string | null;
  jurisdiction: string | null;
  applicability: string | null;
  complianceType: CiComplianceType | null;
  /** What should change in practice, from the analysis. */
  implications: string[];
  categories: string[];
}

/** Per-regulator settings kept beside the company profile (migration 0027). */
export interface CiRegulatorSettings {
  companyId: string;
  shortCode: string | null;
  jurisdiction: string | null;
  scanCadence: import("../regulator-schedule").ScanCadence;
  lastScheduledRunAt: string | null;
  lastScheduledRunSummary: string | null;
}
