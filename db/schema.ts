import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
};

export const personaProfiles = sqliteTable("persona_profiles", {
  id: text("id").primaryKey(),
  profileJson: text("profile_json").notNull(),
  revision: integer("revision").notNull().default(1),
  ...timestamps,
});

export const personaSources = sqliteTable("persona_sources", {
  id: text("id").primaryKey(),
  documentJson: text("document_json").notNull(),
});

export const personaWizardDrafts = sqliteTable("persona_wizard_drafts", {
  id: text("id").primaryKey(),
  draftJson: text("draft_json").notNull(),
  revision: integer("revision").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull().default(""),
  ...timestamps,
});

export const providers = sqliteTable("providers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  providerType: text("provider_type").notNull(),
  websiteUrl: text("website_url"),
  status: text("status").notNull().default("active"),
  notes: text("notes"),
  ...timestamps,
});

export const models = sqliteTable("models", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providers.id),
  providerModelId: text("provider_model_id").notNull(),
  displayName: text("display_name").notNull(),
  category: text("category").notNull(),
  status: text("status").notNull().default("active"),
  ...timestamps,
}, (table) => [uniqueIndex("models_provider_model_idx").on(table.providerId, table.providerModelId)]);

export const rateVersions = sqliteTable("rate_versions", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providers.id),
  modelId: text("model_id").references(() => models.id),
  productName: text("product_name").notNull(),
  billingUnit: text("billing_unit").notNull(),
  currency: text("currency").notNull().default("USD"),
  inputRate: integer("input_rate_micros"),
  cachedInputRate: integer("cached_input_rate_micros"),
  outputRate: integer("output_rate_micros"),
  reasoningRate: integer("reasoning_rate_micros"),
  unitRate: integer("unit_rate_micros"),
  effectiveFrom: text("effective_from").notNull(),
  effectiveTo: text("effective_to"),
  sourceUrl: text("source_url"),
  sourceNote: text("source_note"),
  sourceType: text("source_type").notNull(),
  lastVerifiedAt: text("last_verified_at").notNull(),
  status: text("status").notNull().default("verified"),
  ...timestamps,
}, (table) => [index("rates_lookup_idx").on(table.providerId, table.modelId, table.effectiveFrom)]);

export const exchangeRates = sqliteTable("exchange_rates", {
  id: text("id").primaryKey(),
  baseCurrency: text("base_currency").notNull(),
  quoteCurrency: text("quote_currency").notNull(),
  rateMillionths: integer("rate_millionths").notNull(),
  effectiveDate: text("effective_date").notNull(),
  source: text("source").notNull(),
  sourceUrl: text("source_url"),
  importedAt: text("imported_at").notNull(),
});

export const usageEvents = sqliteTable("usage_events", {
  id: text("id").primaryKey(),
  externalEventId: text("external_event_id").notNull().unique(),
  timestamp: text("timestamp").notNull(),
  receivedAt: text("received_at").notNull(),
  projectId: text("project_id").notNull().references(() => projects.id),
  module: text("module").notNull(),
  workflow: text("workflow").notNull(),
  task: text("task").notNull(),
  providerId: text("provider_id").notNull().references(() => providers.id),
  modelId: text("model_id").references(() => models.id),
  modelName: text("model_name").notNull(),
  environment: text("environment").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  reasoningTokens: integer("reasoning_tokens").notNull().default(0),
  imageUnits: integer("image_units").notNull().default(0),
  audioUnits: integer("audio_units").notNull().default(0),
  toolCalls: integer("tool_calls").notNull().default(0),
  pageCount: integer("page_count").notNull().default(0),
  searchCount: integer("search_count").notNull().default(0),
  creditCount: integer("credit_count").notNull().default(0),
  browserMinutes: real("browser_minutes").notNull().default(0),
  latencyMs: integer("latency_ms"),
  retryCount: integer("retry_count").notNull().default(0),
  status: text("status").notNull(),
  requestId: text("request_id"),
  traceId: text("trace_id"),
  promptVersion: text("prompt_version"),
  estimatedCostUsdMicros: integer("estimated_cost_usd_micros"),
  estimatedCostSekMicros: integer("estimated_cost_sek_micros"),
  providerReportedCostUsdMicros: integer("provider_reported_cost_usd_micros"),
  providerReportedCostSekMicros: integer("provider_reported_cost_sek_micros"),
  confirmedCostUsdMicros: integer("confirmed_cost_usd_micros"),
  confirmedCostSekMicros: integer("confirmed_cost_sek_micros"),
  rateVersionId: text("rate_version_id").references(() => rateVersions.id),
  calculationStatus: text("calculation_status").notNull(),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  rawUsageJson: text("raw_usage_json").notNull().default("{}"),
  keySource: text("key_source").notNull().default("pooled"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("usage_timestamp_idx").on(table.timestamp), index("usage_workflow_idx").on(table.workflow)]);

export const workspaceSettings = sqliteTable("workspace_settings", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const appUsers = sqliteTable("app_users", {
  email: text("email").primaryKey(),
  role: text("role").notNull().default("member"),
  workspaceId: text("workspace_id").notNull().default("admin"),
  displayName: text("display_name"),
  createdAt: text("created_at").notNull(),
  disabledAt: text("disabled_at"),
  pooledCapUsd: real("pooled_cap_usd").notNull().default(5),
});

export const workspaceCredentials = sqliteTable("workspace_credentials", {
  provider: text("provider").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  last4: text("last4").notNull(),
  status: text("status").notNull().default("unchecked"),
  checkedAt: text("checked_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const subscriptions = sqliteTable("subscriptions", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").references(() => providers.id),
  name: text("name").notNull(),
  purpose: text("purpose").notNull(),
  category: text("category").notNull(),
  costClassification: text("cost_classification").notNull(),
  amountMicros: integer("amount_micros").notNull(),
  currency: text("currency").notNull(),
  billingFrequency: text("billing_frequency").notNull(),
  startDate: text("start_date").notNull(),
  renewalDate: text("renewal_date"),
  status: text("status").notNull(),
  environment: text("environment").notNull(),
  notes: text("notes"),
  ...timestamps,
});

export const budgets = sqliteTable("budgets", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  periodType: text("period_type").notNull(),
  amountMicros: integer("amount_micros").notNull(),
  currency: text("currency").notNull(),
  warningThresholdsJson: text("warning_thresholds_json").notNull(),
  activeFrom: text("active_from").notNull(),
  activeTo: text("active_to"),
});

export const issues = sqliteTable("issues", {
  id: text("id").primaryKey(),
  severity: text("severity").notNull(),
  type: text("type").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  projectId: text("project_id").references(() => projects.id),
  providerId: text("provider_id").references(() => providers.id),
  usageEventId: text("usage_event_id").references(() => usageEvents.id),
  workflow: text("workflow"),
  suggestedAction: text("suggested_action").notNull(),
  technicalDetailsJson: text("technical_details_json").notNull().default("{}"),
  fingerprint: text("fingerprint"),
  occurrenceCount: integer("occurrence_count").notNull().default(1),
  status: text("status").notNull().default("open"),
  detectedAt: text("detected_at").notNull(),
  resolvedAt: text("resolved_at"),
}, (table) => [
  index("issues_status_fingerprint_idx").on(table.status, table.fingerprint),
  uniqueIndex("issues_open_fingerprint_unique_idx")
    .on(table.fingerprint)
    .where(sql`${table.status} = 'open' AND ${table.fingerprint} IS NOT NULL`),
]);

export const issueUsageEvents = sqliteTable("issue_usage_events", {
  issueId: text("issue_id").notNull().references(() => issues.id),
  usageEventId: text("usage_event_id").notNull().references(() => usageEvents.id),
  linkedAt: text("linked_at").notNull(),
}, (table) => [
  uniqueIndex("issue_usage_events_unique_idx").on(table.issueId, table.usageEventId),
  index("issue_usage_events_issue_idx").on(table.issueId, table.linkedAt),
]);

export const aiTaskRuns = sqliteTable("ai_task_runs", {
  taskId: text("task_id").primaryKey(),
  projectId: text("project_id").notNull(),
  moduleId: text("module_id").notNull(),
  frameworkId: text("framework_id"),
  workflowId: text("workflow_id").notNull(),
  taskKind: text("task_kind").notNull(),
  outputFormat: text("output_format").notNull(),
  qualityTier: text("quality_tier").notNull(),
  policyVersion: text("policy_version").notNull(),
  normalizedConstraintsJson: text("normalized_constraints_json").notNull(),
  candidatesJson: text("candidates_json").notNull(),
  executionPlanJson: text("execution_plan_json"),
  selectedProviderId: text("selected_provider_id"),
  selectedModelId: text("selected_model_id"),
  finalStatus: text("final_status"),
  finalFailureCode: text("final_failure_code"),
  totalEstimatedCostUsdMicros: integer("total_estimated_cost_usd_micros"),
  totalReportedCostUsdMicros: integer("total_reported_cost_usd_micros"),
  totalLatencyMs: integer("total_latency_ms"),
  feedbackTokenHash: text("feedback_token_hash").notNull(),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at"),
}, (table) => [
  index("ai_task_runs_module_kind_idx").on(table.moduleId, table.taskKind),
  index("ai_task_runs_framework_idx").on(table.frameworkId),
  index("ai_task_runs_model_idx").on(table.selectedProviderId, table.selectedModelId),
  index("ai_task_runs_created_idx").on(table.createdAt),
]);

export const aiTaskAttempts = sqliteTable("ai_task_attempts", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => aiTaskRuns.taskId),
  attemptNumber: integer("attempt_number").notNull(),
  attemptType: text("attempt_type").notNull(),
  providerId: text("provider_id").notNull(),
  modelId: text("model_id").notNull(),
  candidateScoreJson: text("candidate_score_json"),
  routingReason: text("routing_reason").notNull(),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at").notNull(),
  inputTokens: integer("input_tokens"),
  cachedInputTokens: integer("cached_input_tokens"),
  outputTokens: integer("output_tokens"),
  estimatedCostUsdMicros: integer("estimated_cost_usd_micros"),
  reportedCostUsdMicros: integer("reported_cost_usd_micros"),
  latencyMs: integer("latency_ms").notNull(),
  providerResultStatus: text("provider_result_status").notNull(),
  validationPassed: integer("validation_passed", { mode: "boolean" }).notNull(),
  validationJson: text("validation_json").notNull(),
  failureCategory: text("failure_category"),
  retryReason: text("retry_reason"),
  providerErrorCode: text("provider_error_code"),
  safeErrorMessage: text("safe_error_message"),
  providerRequestId: text("provider_request_id"),
  responseCategory: text("response_category"),
  validationCategory: text("validation_category"),
}, (table) => [
  uniqueIndex("ai_task_attempts_task_number_idx").on(table.taskId, table.attemptNumber),
  index("ai_task_attempts_performance_idx").on(table.providerId, table.modelId),
  index("ai_task_attempts_completed_idx").on(table.completedAt),
]);

export const aiQuotaScopes = sqliteTable("ai_quota_scopes", {
  id: text("id").primaryKey(),
  scopeType: text("scope_type", { enum: ["framework", "task_kind"] }).notNull(),
  scopeId: text("scope_id").notNull(),
  windowHours: integer("window_hours").notNull().default(24),
  quotaUsdMicros: integer("quota_usd_micros"),
  suggestedUsdMicros: integer("suggested_usd_micros"),
  suggestedAt: text("suggested_at"),
  sampleSizeAtSuggestion: integer("sample_size_at_suggestion"),
  calibrationState: text("calibration_state", {
    enum: ["calibrating", "suggested", "accepted", "custom"],
  }).notNull().default("calibrating"),
  suggestionDismissedUntil: text("suggestion_dismissed_until"),
  ...timestamps,
}, (table) => [
  uniqueIndex("ai_quota_scopes_scope_idx").on(table.scopeType, table.scopeId),
]);

export const aiTaskFeedback = sqliteTable("ai_task_feedback", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => aiTaskRuns.taskId),
  moduleId: text("module_id").notNull(),
  outcome: text("outcome").notNull(),
  scoresJson: text("scores_json").notNull().default("{}"),
  reasonCodesJson: text("reason_codes_json").notNull().default("[]"),
  comments: text("comments"),
  editedOutputProvided: integer("edited_output_provided", { mode: "boolean" }),
  editDistanceEstimate: real("edit_distance_estimate"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("ai_task_feedback_task_idx").on(table.taskId),
  index("ai_task_feedback_module_outcome_idx").on(table.moduleId, table.outcome),
]);

export const ciCompanies = sqliteTable("ci_companies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  legalEntitiesJson: text("legal_entities_json").notNull().default("[]"),
  websiteUrl: text("website_url"),
  productUrlsJson: text("product_urls_json").notNull().default("[]"),
  socialUrlsJson: text("social_urls_json").notNull().default("[]"),
  dataSourcesJson: text("data_sources_json").notNull().default("[]"),
  notes: text("notes"),
  status: text("status").notNull().default("active"),
  category: text("category").notNull().default("competitor"),
  websiteValidatedAt: text("website_validated_at"),
  logoUrl: text("logo_url"),
  logoSource: text("logo_source"),
  logoUpdatedAt: text("logo_updated_at"),
  recognitionState: text("recognition_state").notNull().default("unvalidated"),
  scanState: text("scan_state").notNull().default("unscanned"),
  organisationType: text("organisation_type"),
  relationshipsJson: text("relationships_json").notNull().default("[]"),
  updateSourceUrlsJson: text("update_source_urls_json").notNull().default("[]"),
  // Field names a user has explicitly accepted/edited at least once; gates future overwrite suggestions.
  validatedFieldsJson: text("validated_fields_json").notNull().default("[]"),
  isSelf: integer("is_self", { mode: "boolean" }).notNull().default(false),
  ...timestamps,
}, (table) => [
  uniqueIndex("ci_companies_slug_idx").on(table.slug),
  index("ci_companies_status_idx").on(table.status, table.name),
  index("ci_companies_category_status_idx").on(table.category, table.status, table.name),
]);

export const ciSources = sqliteTable("ci_sources", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  sourceType: text("source_type").notNull().default("website"),
  label: text("label").notNull(),
  url: text("url").notNull(),
  canonicalUrl: text("canonical_url").notNull(),
  isOfficialSource: integer("is_official_source", { mode: "boolean" }).notNull().default(false),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  cadenceHours: integer("cadence_hours").notNull().default(168),
  etag: text("etag"),
  lastModified: text("last_modified"),
  lastCheckedAt: text("last_checked_at"),
  nextDueAt: text("next_due_at"),
  latestStatus: text("latest_status").notNull().default("not_checked"),
  enabledBeforeArchive: integer("enabled_before_archive", { mode: "boolean" }),
  statusBeforeArchive: text("status_before_archive"),
  // Source register (framework D1): two-axis grade code such as "C2".
  reliabilityGrade: text("reliability_grade"),
  gradeOverride: text("grade_override"),
  registerNote: text("register_note"),
  monitoringState: text("monitoring_state").notNull().default("monitor"),
  ...timestamps,
}, (table) => [
  uniqueIndex("ci_sources_company_url_idx").on(table.companyId, table.canonicalUrl),
  index("ci_sources_due_idx").on(table.enabled, table.nextDueAt),
]);

export const ciEvidence = sqliteTable("ci_evidence", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  sourceId: text("source_id").references(() => ciSources.id),
  versionNumber: integer("version_number").notNull().default(1),
  previousEvidenceId: text("previous_evidence_id"),
  duplicateOfId: text("duplicate_of_id"),
  originalUrl: text("original_url"),
  canonicalUrl: text("canonical_url"),
  title: text("title").notNull(),
  author: text("author"),
  language: text("language"),
  mediaType: text("media_type").notNull().default("text/plain"),
  publishedAt: text("published_at"),
  retrievedAt: text("retrieved_at").notNull(),
  originalContent: text("original_content").notNull(),
  normalizedContent: text("normalized_content").notNull(),
  originalHash: text("original_hash").notNull(),
  normalizedHash: text("normalized_hash").notNull(),
  isOfficialSource: integer("is_official_source", { mode: "boolean" }).notNull().default(false),
  metadataJson: text("metadata_json").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("ci_evidence_source_version_idx").on(table.sourceId, table.versionNumber),
  index("ci_evidence_company_retrieved_idx").on(table.companyId, table.retrievedAt),
  index("ci_evidence_hash_idx").on(table.normalizedHash),
]);

export const ciSourceChecks = sqliteTable("ci_source_checks", {
  id: text("id").primaryKey(),
  sourceId: text("source_id").notNull().references(() => ciSources.id),
  status: text("status").notNull(),
  httpStatus: integer("http_status"),
  requestedUrl: text("requested_url").notNull(),
  finalUrl: text("final_url"),
  contentType: text("content_type"),
  etag: text("etag"),
  lastModified: text("last_modified"),
  originalHash: text("original_hash"),
  normalizedHash: text("normalized_hash"),
  evidenceId: text("evidence_id").references(() => ciEvidence.id),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  checkedAt: text("checked_at").notNull(),
  durationMs: integer("duration_ms").notNull(),
}, (table) => [
  index("ci_source_checks_source_checked_idx").on(table.sourceId, table.checkedAt),
]);

export const ciTaxonomyTerms = sqliteTable("ci_taxonomy_terms", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  label: text("label").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  // "topic" (the taxonomy) or "buying_stage" (the eight-stage lifecycle).
  dimension: text("dimension").notNull().default("topic"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const ciEvidenceClassifications = sqliteTable("ci_evidence_classifications", {
  id: text("id").primaryKey(),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  termId: text("term_id").notNull().references(() => ciTaxonomyTerms.id),
  classificationSource: text("classification_source").notNull(),
  confidence: real("confidence").notNull(),
  corrected: integer("corrected", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("ci_evidence_classification_idx").on(
    table.evidenceId,
    table.termId,
    table.classificationSource,
  ),
]);

export const ciProcessingRuns = sqliteTable("ci_processing_runs", {
  id: text("id").primaryKey(),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  pipelineVersion: text("pipeline_version").notNull(),
  status: text("status").notNull(),
  stagesJson: text("stages_json").notNull().default("{}"),
  errorCode: text("error_code"),
  aiTaskId: text("ai_task_id"),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
}, (table) => [
  index("ci_processing_runs_evidence_idx").on(table.evidenceId, table.startedAt),
]);

export const ciAnalyses = sqliteTable("ci_analyses", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  taskId: text("task_id"),
  feedbackToken: text("feedback_token"),
  version: integer("version").notNull().default(1),
  status: text("status").notNull(),
  outputJson: text("output_json").notNull().default("{}"),
  confidence: real("confidence").notNull().default(0),
  instructionVersion: text("instruction_version").notNull(),
  schemaVersion: text("schema_version").notNull(),
  analysisVersion: text("analysis_version").notNull(),
  policyVersion: text("policy_version"),
  providerId: text("provider_id"),
  modelId: text("model_id"),
  unresolvedReason: text("unresolved_reason"),
  supersedesId: text("supersedes_id"),
  generatedAt: text("generated_at").notNull(),
}, (table) => [
  index("ci_analyses_evidence_version_idx").on(table.evidenceId, table.version),
]);

export const ciInsights = sqliteTable("ci_insights", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  analysisId: text("analysis_id").notNull().references(() => ciAnalyses.id),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  factsJson: text("facts_json").notNull().default("[]"),
  observationsJson: text("observations_json").notNull().default("[]"),
  assumptionsJson: text("assumptions_json").notNull().default("[]"),
  implicationsJson: text("implications_json").notNull().default("[]"),
  risksJson: text("risks_json").notNull().default("[]"),
  opportunitiesJson: text("opportunities_json").notNull().default("[]"),
  recommendedActionsJson: text("recommended_actions_json").notNull().default("[]"),
  strategicImportance: integer("strategic_importance").notNull(),
  relevance: integer("relevance").notNull(),
  confidence: integer("confidence").notNull(),
  novelty: integer("novelty").notNull(),
  recency: integer("recency").notNull(),
  evidenceQuality: integer("evidence_quality").notNull(),
  feedbackScore: integer("feedback_score").notNull().default(50),
  finalScore: integer("final_score").notNull(),
  rankingPolicyVersion: text("ranking_policy_version").notNull(),
  categoriesJson: text("categories_json").notNull().default("[]"),
  rationale: text("rationale").notNull(),
  status: text("status").notNull().default("active"),
  version: integer("version").notNull().default(1),
  supersedesId: text("supersedes_id"),
  generatedAt: text("generated_at").notNull(),
  effectiveDate: text("effective_date"),
  jurisdiction: text("jurisdiction"),
  applicability: text("applicability"),
  complianceType: text("compliance_type"),
  detectedLanguage: text("detected_language"),
}, (table) => [
  index("ci_insights_company_score_idx").on(table.companyId, table.status, table.finalScore),
]);

export const ciInsightEvidence = sqliteTable("ci_insight_evidence", {
  insightId: text("insight_id").notNull().references(() => ciInsights.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  excerpt: text("excerpt").notNull(),
  claim: text("claim").notNull(),
});

export const ciBriefs = sqliteTable("ci_briefs", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  title: text("title").notNull(),
  readinessJson: text("readiness_json"),
  contentMarkdown: text("content_markdown").notNull(),
  version: integer("version").notNull().default(1),
  status: text("status").notNull().default("active"),
  taskId: text("task_id"),
  feedbackToken: text("feedback_token"),
  analysisVersion: text("analysis_version").notNull(),
  instructionVersion: text("instruction_version").notNull(),
  schemaVersion: text("schema_version").notNull(),
  supersedesId: text("supersedes_id"),
  generatedAt: text("generated_at").notNull(),
}, (table) => [
  index("ci_briefs_company_version_idx").on(table.companyId, table.version),
]);

export const ciBriefEvidence = sqliteTable("ci_brief_evidence", {
  briefId: text("brief_id").notNull().references(() => ciBriefs.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
});

export const ciFeedback = sqliteTable("ci_feedback", {
  id: text("id").primaryKey(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  taskId: text("task_id"),
  outcome: text("outcome").notNull(),
  helpful: integer("helpful", { mode: "boolean" }),
  comment: text("comment"),
  // Structured decision event: what was decided, why, under which policy versions.
  decision: text("decision"),
  reason: text("reason"),
  policyVersionsJson: text("policy_versions_json").notNull().default("{}"),
  patternJson: text("pattern_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("ci_feedback_entity_idx").on(table.entityType, table.entityId, table.createdAt),
]);

export const ciAnnotations = sqliteTable("ci_annotations", {
  id: text("id").primaryKey(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  body: text("body").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("ci_annotations_entity_idx").on(table.entityType, table.entityId, table.createdAt),
]);

export const ciCompanyProfileScanRuns = sqliteTable("ci_company_profile_scan_runs", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  trigger: text("trigger").notNull(),
  status: text("status").notNull(),
  companyUpdatedAt: text("company_updated_at").notNull(),
  taskId: text("task_id"),
  feedbackToken: text("feedback_token"),
  providerId: text("provider_id"),
  modelId: text("model_id"),
  policyVersion: text("policy_version"),
  instructionVersion: text("instruction_version").notNull(),
  schemaVersion: text("schema_version").notNull(),
  scanVersion: text("scan_version").notNull(),
  safeErrorCode: text("safe_error_code"),
  unresolvedReason: text("unresolved_reason"),
  reviewOutcome: text("review_outcome"),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
  researchTopicsJson: text("research_topics_json").notNull().default("[]"),
}, (table) => [
  index("ci_company_profile_scans_company_started_idx").on(
    table.companyId,
    table.startedAt,
  ),
  index("ci_company_profile_scans_status_idx").on(table.status, table.startedAt),
]);

export const ciCompanyKnowledgeCandidates = sqliteTable("ci_company_knowledge_candidates", {
  id: text("id").primaryKey(),
  scanId: text("scan_id").notNull().references(() => ciCompanyProfileScanRuns.id),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  topic: text("topic").notNull(),
  statement: text("statement").notNull(),
  confidence: integer("confidence").notNull(),
  rationale: text("rationale").notNull(),
  evidenceReferencesJson: text("evidence_references_json").notNull(),
  status: text("status").notNull().default("pending"),
  rejectionReason: text("rejection_reason"),
  reviewedAt: text("reviewed_at"),
  appliedAt: text("applied_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("ci_company_knowledge_candidates_scan_idx").on(table.scanId, table.status),
  index("ci_company_knowledge_candidates_company_idx").on(table.companyId, table.status),
]);

export const ciCompanyKnowledgeItems = sqliteTable("ci_company_knowledge_items", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  topic: text("topic").notNull(),
  statement: text("statement").notNull(),
  confidence: integer("confidence").notNull(),
  originScanId: text("origin_scan_id").notNull().references(() => ciCompanyProfileScanRuns.id),
  originCandidateId: text("origin_candidate_id").notNull().references(() => ciCompanyKnowledgeCandidates.id),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("ci_company_knowledge_items_candidate_idx").on(table.originCandidateId),
  index("ci_company_knowledge_items_company_idx").on(table.companyId, table.topic, table.createdAt),
]);

export const ciCompanyKnowledgeItemSources = sqliteTable("ci_company_knowledge_item_sources", {
  id: text("id").primaryKey(),
  knowledgeItemId: text("knowledge_item_id").notNull().references(() => ciCompanyKnowledgeItems.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  sourceUrl: text("source_url").notNull(),
  excerpt: text("excerpt").notNull(),
  claim: text("claim").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("ci_company_knowledge_sources_item_idx").on(table.knowledgeItemId),
  index("ci_company_knowledge_sources_evidence_idx").on(table.evidenceId),
]);

export const ciCompanyProfileScanEvidence = sqliteTable("ci_company_profile_scan_evidence", {
  scanId: text("scan_id").notNull().references(() => ciCompanyProfileScanRuns.id),
  evidenceId: text("evidence_id").references(() => ciEvidence.id),
  canonicalUrl: text("canonical_url").notNull(),
  collectionStatus: text("collection_status").notNull(),
  errorCode: text("error_code"),
}, (table) => [
  uniqueIndex("ci_company_profile_scan_evidence_url_idx").on(
    table.scanId,
    table.canonicalUrl,
  ),
  index("ci_company_profile_scan_evidence_evidence_idx").on(table.evidenceId),
]);

export const ciCompanyFieldSuggestions = sqliteTable("ci_company_field_suggestions", {
  id: text("id").primaryKey(),
  scanId: text("scan_id").references(() => ciCompanyProfileScanRuns.id),
  proposalRunId: text("proposal_run_id"),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  fieldName: text("field_name").notNull(),
  operation: text("operation").notNull(),
  suggestedValueJson: text("suggested_value_json").notNull(),
  confidence: integer("confidence").notNull(),
  rationale: text("rationale").notNull(),
  evidenceReferencesJson: text("evidence_references_json").notNull(),
  status: text("status").notNull().default("pending"),
  rejectionReason: text("rejection_reason"),
  reviewedAt: text("reviewed_at"),
  appliedAt: text("applied_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("ci_company_field_suggestions_scan_idx").on(table.scanId, table.status),
  index("ci_company_field_suggestions_proposal_idx").on(table.proposalRunId, table.status),
  index("ci_company_field_suggestions_pending_idx").on(
    table.companyId,
    table.status,
  ),
]);

export const ciCompanyProfileRevisions = sqliteTable("ci_company_profile_revisions", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  source: text("source").notNull(),
  scanId: text("scan_id").references(() => ciCompanyProfileScanRuns.id),
  proposalRunId: text("proposal_run_id"),
  beforeProfileJson: text("before_profile_json").notNull(),
  afterProfileJson: text("after_profile_json").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("ci_company_profile_revisions_company_idx").on(
    table.companyId,
    table.createdAt,
  ),
]);

export const ciOperations = sqliteTable("ci_operations", {
  id: text("id").primaryKey(),
  operationType: text("operation_type").notNull(),
  parentOperationId: text("parent_operation_id"),
  correlationKey: text("correlation_key"),
  retryOfId: text("retry_of_id"),
  companyId: text("company_id").references(() => ciCompanies.id),
  sourceId: text("source_id").references(() => ciSources.id),
  evidenceId: text("evidence_id").references(() => ciEvidence.id),
  scanId: text("scan_id").references(() => ciCompanyProfileScanRuns.id),
  analysisId: text("analysis_id").references(() => ciAnalyses.id),
  proposalId: text("proposal_id"),
  briefId: text("brief_id").references(() => ciBriefs.id),
  state: text("state").notNull(),
  stage: text("stage").notNull(),
  completedUnits: integer("completed_units").notNull().default(0),
  totalUnits: integer("total_units"),
  message: text("message").notNull(),
  safeErrorCode: text("safe_error_code"),
  retryable: integer("retryable", { mode: "boolean" }).notNull().default(false),
  attemptCount: integer("attempt_count").notNull().default(0),
  initiator: text("initiator").notNull(),
  createdAt: text("created_at").notNull(),
  startedAt: text("started_at"),
  heartbeatAt: text("heartbeat_at"),
  completedAt: text("completed_at"),
  resultRoute: text("result_route"),
  resolvedByOperationId: text("resolved_by_operation_id"),
}, (table) => [
  uniqueIndex("ci_operations_correlation_idx").on(table.correlationKey),
  index("ci_operations_active_idx").on(table.state, table.heartbeatAt, table.createdAt),
  index("ci_operations_company_idx").on(table.companyId, table.createdAt),
]);

export const ciOperationalIssues = sqliteTable("ci_operational_issues", {
  id: text("id").primaryKey(),
  fingerprint: text("fingerprint").notNull(),
  issueType: text("issue_type").notNull(),
  companyId: text("company_id").references(() => ciCompanies.id),
  sourceId: text("source_id").references(() => ciSources.id),
  evidenceId: text("evidence_id").references(() => ciEvidence.id),
  scanId: text("scan_id").references(() => ciCompanyProfileScanRuns.id),
  analysisId: text("analysis_id").references(() => ciAnalyses.id),
  proposalId: text("proposal_id"),
  stage: text("stage").notNull(),
  safeErrorCode: text("safe_error_code").notNull(),
  status: text("status").notNull().default("open"),
  occurrenceCount: integer("occurrence_count").notNull().default(1),
  preservedWork: text("preserved_work").notNull(),
  failedWork: text("failed_work").notNull(),
  retryability: text("retryability").notNull(),
  primaryAction: text("primary_action").notNull(),
  primaryActionRoute: text("primary_action_route").notNull(),
  alternativeActionsJson: text("alternative_actions_json").notNull().default("[]"),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  lastOperationId: text("last_operation_id").references(() => ciOperations.id),
  resolvedAt: text("resolved_at"),
  resolvedByOperationId: text("resolved_by_operation_id").references(() => ciOperations.id),
  resolutionSummary: text("resolution_summary"),
}, (table) => [
  uniqueIndex("ci_operational_issues_fingerprint_idx").on(table.fingerprint),
  index("ci_operational_issues_open_idx").on(table.status, table.issueType, table.lastSeenAt),
]);

export const ciIssueEvents = sqliteTable("ci_issue_events", {
  id: text("id").primaryKey(),
  issueId: text("issue_id").notNull().references(() => ciOperationalIssues.id),
  operationId: text("operation_id").references(() => ciOperations.id),
  stage: text("stage").notNull(),
  safeErrorCode: text("safe_error_code").notNull(),
  canonicalUrl: text("canonical_url"),
  safeDetailsJson: text("safe_details_json").notNull().default("{}"),
  pipelineVersion: text("pipeline_version"),
  policyVersion: text("policy_version"),
  occurredAt: text("occurred_at").notNull(),
}, (table) => [
  index("ci_issue_events_issue_idx").on(table.issueId, table.occurredAt),
]);

export const ciResolutionSignals = sqliteTable("ci_resolution_signals", {
  id: text("id").primaryKey(),
  issueId: text("issue_id").references(() => ciOperationalIssues.id),
  operationId: text("operation_id").references(() => ciOperations.id),
  replacementOperationId: text("replacement_operation_id").references(() => ciOperations.id),
  chosenAction: text("chosen_action").notNull(),
  outcome: text("outcome").notNull(),
  userReason: text("user_reason"),
  sourceClass: text("source_class"),
  host: text("host"),
  redirectPattern: text("redirect_pattern"),
  safeErrorCategory: text("safe_error_category"),
  providerId: text("provider_id"),
  modelId: text("model_id"),
  pipelineVersion: text("pipeline_version"),
  policyVersion: text("policy_version"),
  consentScope: text("consent_scope").notNull().default("structured_outcome_only"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("ci_resolution_signals_policy_idx").on(
    table.safeErrorCategory,
    table.pipelineVersion,
    table.policyVersion,
  ),
]);

export const ciScanManifest = sqliteTable("ci_scan_manifest", {
  id: text("id").primaryKey(),
  scanId: text("scan_id").notNull().references(() => ciCompanyProfileScanRuns.id),
  requestedUrl: text("requested_url").notNull(),
  finalUrl: text("final_url"),
  aliasesJson: text("aliases_json").notNull().default("[]"),
  sourceClass: text("source_class").notNull(),
  accessMode: text("access_mode").notNull(),
  decision: text("decision").notNull(),
  scoreJson: text("score_json").notNull().default("{}"),
  collectionStatus: text("collection_status").notNull(),
  safeErrorCode: text("safe_error_code"),
  evidenceId: text("evidence_id").references(() => ciEvidence.id),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("ci_scan_manifest_requested_idx").on(table.scanId, table.requestedUrl),
  index("ci_scan_manifest_final_idx").on(table.scanId, table.finalUrl),
]);

export const ciEvidenceAliases = sqliteTable("ci_evidence_aliases", {
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  requestedUrl: text("requested_url").notNull(),
  finalUrl: text("final_url").notNull(),
  scanId: text("scan_id").references(() => ciCompanyProfileScanRuns.id),
  createdAt: text("created_at").notNull(),
});

export const ciArchiveRetrievals = sqliteTable("ci_archive_retrievals", {
  id: text("id").primaryKey(),
  operationId: text("operation_id").notNull().references(() => ciOperations.id),
  issueId: text("issue_id").references(() => ciOperationalIssues.id),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  originalTargetUrl: text("original_target_url").notNull(),
  snapshotUrl: text("snapshot_url").notNull(),
  archiveHost: text("archive_host").notNull(),
  snapshotAt: text("snapshot_at"),
  retrievedAt: text("retrieved_at").notNull(),
  acquisitionMethod: text("acquisition_method").notNull().default("user_selected_public_snapshot"),
  initiatedBy: text("initiated_by").notNull(),
  evidenceId: text("evidence_id").references(() => ciEvidence.id),
  resolvedIssue: integer("resolved_issue", { mode: "boolean" }).notNull().default(false),
}, (table) => [
  uniqueIndex("ci_archive_retrievals_operation_idx").on(table.operationId),
]);

export const ciEvidenceWorkflowState = sqliteTable("ci_evidence_workflow_state", {
  evidenceId: text("evidence_id").primaryKey().references(() => ciEvidence.id),
  reviewedAt: text("reviewed_at"),
  reviewedBy: text("reviewed_by"),
  profileLinkedAt: text("profile_linked_at"),
  latestProposalId: text("latest_proposal_id"),
  // A person's own triage of a regulatory update; independent of profile review.
  reviewStatus: text("review_status").notNull().default("new"),
  impact: text("impact"),
  // Set once the evidence contributed to a product (signal, event, knowledge item, dossier).
  processedAt: text("processed_at"),
  updatedAt: text("updated_at").notNull(),
});

export const ciEvidenceProducts = sqliteTable("ci_evidence_products", {
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  productType: text("product_type").notNull(),
  productId: text("product_id").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.evidenceId, table.productType, table.productId] }),
  index("ci_evidence_products_product_idx").on(table.productType, table.productId),
]);

// Context evolution timeline (migration 0030). CHECK constraints live in the SQL file.
export const ciEvents = sqliteTable("ci_events", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  eventDate: text("event_date").notNull(),
  datePrecision: text("date_precision").notNull().default("day"),
  eventType: text("event_type").notNull(),
  appearanceRole: text("appearance_role"),
  description: text("description").notNull(),
  context: text("context"),
  state: text("state").notNull().default("proposed"),
  origin: text("origin").notNull(),
  manualNote: text("manual_note"),
  sourceUrl: text("source_url"),
  confidence: integer("confidence"),
  rationale: text("rationale"),
  supersedesId: text("supersedes_id"),
  operationId: text("operation_id").references(() => ciOperations.id),
  taskId: text("task_id"),
  schemaVersion: text("schema_version"),
  rejectionReason: text("rejection_reason"),
  createdAt: text("created_at").notNull(),
  reviewedAt: text("reviewed_at"),
}, (table) => [
  index("ci_events_company_date_idx").on(table.companyId, table.eventDate),
  index("ci_events_state_idx").on(table.state, table.eventDate),
  index("ci_events_operation_idx").on(table.operationId),
  index("ci_events_supersedes_idx").on(table.supersedesId),
]);

export const ciEventEvidence = sqliteTable("ci_event_evidence", {
  eventId: text("event_id").notNull().references(() => ciEvents.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  excerpt: text("excerpt").notNull(),
  evidenceSpanId: text("evidence_span_id"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.eventId, table.evidenceId] }),
  index("ci_event_evidence_evidence_idx").on(table.evidenceId),
]);

// Several dates per event and verified links between events (migration 0064).
export const ciEventDates = sqliteTable("ci_event_dates", {
  id: text("id").primaryKey(),
  eventId: text("event_id").notNull().references(() => ciEvents.id),
  label: text("label").notNull(),
  date: text("date").notNull(),
  datePrecision: text("date_precision").notNull().default("day"),
  position: integer("position").notNull().default(0),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("ci_event_dates_event_idx").on(table.eventId, table.position),
]);

export const ciNamedThings = sqliteTable("ci_named_things", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  kind: text("kind").notNull().default("other"),
  state: text("state").notNull().default("tracked"),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  flaggedAt: text("flagged_at"),
  signalId: text("signal_id"),
}, (table) => [
  uniqueIndex("ci_named_things_company_name_idx").on(table.companyId, table.normalizedName),
]);

export const ciNamedThingMentions = sqliteTable("ci_named_thing_mentions", {
  thingId: text("thing_id").notNull().references(() => ciNamedThings.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  excerpt: text("excerpt").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.thingId, table.evidenceId] }),
  index("ci_named_thing_mentions_evidence_idx").on(table.evidenceId),
]);

export const ciNamedThingReads = sqliteTable("ci_named_thing_reads", {
  evidenceId: text("evidence_id").primaryKey().references(() => ciEvidence.id),
  readAt: text("read_at").notNull(),
  found: integer("found").notNull().default(0),
});

export const ciSignalCoverage = sqliteTable("ci_signal_coverage", {
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  windowIndex: integer("window_index").notNull(),
  contentHash: text("content_hash").notNull(),
  operationId: text("operation_id"),
  coveredAt: text("covered_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.evidenceId, table.windowIndex] }),
]);

export const ciEventLinks = sqliteTable("ci_event_links", {
  id: text("id").primaryKey(),
  eventId: text("event_id").notNull().references(() => ciEvents.id),
  linkedEventId: text("linked_event_id").notNull().references(() => ciEvents.id),
  relation: text("relation").notNull(),
  note: text("note"),
  verifiedAt: text("verified_at").notNull(),
}, (table) => [
  index("ci_event_links_event_idx").on(table.eventId),
  index("ci_event_links_linked_idx").on(table.linkedEventId),
]);

export const ciTrends = sqliteTable("ci_trends", {
  id: text("id").primaryKey(),
  companyId: text("company_id").references(() => ciCompanies.id),
  statement: text("statement").notNull(),
  confidence: integer("confidence").notNull(),
  state: text("state").notNull().default("proposed"),
  policyVersion: text("policy_version").notNull(),
  operationId: text("operation_id").references(() => ciOperations.id),
  taskId: text("task_id"),
  rejectionReason: text("rejection_reason"),
  createdAt: text("created_at").notNull(),
  reviewedAt: text("reviewed_at"),
}, (table) => [
  index("ci_trends_company_idx").on(table.companyId, table.state),
]);

export const ciTrendCitations = sqliteTable("ci_trend_citations", {
  trendId: text("trend_id").notNull().references(() => ciTrends.id),
  eventId: text("event_id").references(() => ciEvents.id),
  signalId: text("signal_id"),
});

// Company dossier (migration 0032): versioned, append-only like briefs.
export const ciDossiers = sqliteTable("ci_dossiers", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  version: integer("version").notNull(),
  status: text("status").notNull().default("active"),
  title: text("title").notNull(),
  markdown: text("markdown").notNull(),
  compositionMode: text("composition_mode").notNull().default("deterministic"),
  composedAt: text("composed_at").notNull(),
  operationId: text("operation_id").references(() => ciOperations.id),
  inputsJson: text("inputs_json").notNull().default("{}"),
  noMaterialChange: integer("no_material_change", { mode: "boolean" }).notNull().default(false),
  supersedesId: text("supersedes_id"),
  companyStatus: text("company_status").notNull().default("active"),
  proseReportJson: text("prose_report_json").notNull().default("{}"),
  providerId: text("provider_id"),
  modelId: text("model_id"),
  policyVersion: text("policy_version"),
}, (table) => [
  uniqueIndex("ci_dossiers_company_version_idx").on(table.companyId, table.version),
  index("ci_dossiers_status_idx").on(table.status, table.composedAt),
]);

export const ciDossierSections = sqliteTable("ci_dossier_sections", {
  dossierId: text("dossier_id").notNull().references(() => ciDossiers.id),
  sectionKey: text("section_key").notNull(),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  audienceTagsJson: text("audience_tags_json").notNull().default("[]"),
  readiness: text("readiness").notNull(),
  gapsJson: text("gaps_json").notNull().default("[]"),
  newestEvidenceAt: text("newest_evidence_at"),
  windowDays: integer("window_days").notNull(),
  stale: integer("stale", { mode: "boolean" }).notNull().default(false),
  proseMode: text("prose_mode").notNull().default("deterministic"),
  bodyJson: text("body_json").notNull().default("{}"),
}, (table) => [
  primaryKey({ columns: [table.dossierId, table.sectionKey] }),
]);

export const ciDossierEvidence = sqliteTable("ci_dossier_evidence", {
  dossierId: text("dossier_id").notNull().references(() => ciDossiers.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  sectionKey: text("section_key").notNull(),
  excerpt: text("excerpt").notNull(),
}, (table) => [
  primaryKey({ columns: [table.dossierId, table.evidenceId, table.sectionKey] }),
  index("ci_dossier_evidence_evidence_idx").on(table.evidenceId),
]);
// Signals and buying stage (migration 0031).
export const ciSignals = sqliteTable("ci_signals", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  statement: text("statement").notNull(),
  normalizedStatement: text("normalized_statement").notNull(),
  claimType: integer("claim_type").notNull(),
  confidence: integer("confidence").notNull().default(0),
  rationale: text("rationale").notNull().default(""),
  state: text("state").notNull().default("proposed"),
  stagePrior: text("stage_prior"),
  stageAi: text("stage_ai"),
  operationId: text("operation_id").references(() => ciOperations.id),
  scanId: text("scan_id"),
  matchesSignalId: text("matches_signal_id"),
  mergedIntoId: text("merged_into_id"),
  originalStatement: text("original_statement"),
  rejectionReason: text("rejection_reason"),
  providerId: text("provider_id"),
  modelId: text("model_id"),
  extractionVersion: text("extraction_version"),
  createdAt: text("created_at").notNull(),
  reviewedAt: text("reviewed_at"),
}, (table) => [
  index("ci_signals_company_state_idx").on(table.companyId, table.state, table.createdAt),
  index("ci_signals_operation_idx").on(table.operationId),
]);

export const ciSignalEvidence = sqliteTable("ci_signal_evidence", {
  signalId: text("signal_id").notNull().references(() => ciSignals.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  spanId: text("span_id").notNull(),
  excerpt: text("excerpt").notNull(),
  claim: text("claim"),
  isOccurrence: integer("is_occurrence", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.signalId, table.evidenceId, table.spanId] }),
  index("ci_signal_evidence_evidence_idx").on(table.evidenceId),
]);

export const ciSignalRelations = sqliteTable("ci_signal_relations", {
  signalId: text("signal_id").notNull().references(() => ciSignals.id),
  relationType: text("relation_type").notNull(),
  value: text("value").notNull(),
  refId: text("ref_id"),
}, (table) => [
  primaryKey({ columns: [table.signalId, table.relationType, table.value] }),
  index("ci_signal_relations_lookup_idx").on(table.relationType, table.value),
]);

export const ciEvidenceStage = sqliteTable("ci_evidence_stage", {
  evidenceId: text("evidence_id").primaryKey().references(() => ciEvidence.id),
  priorSlug: text("prior_slug"),
  priorRule: text("prior_rule"),
  priorConfidence: real("prior_confidence"),
  priorVersion: text("prior_version"),
  aiSlug: text("ai_slug"),
  aiConfidence: real("ai_confidence"),
  aiExcerpt: text("ai_excerpt"),
  effectiveSlug: text("effective_slug"),
  effectiveConfidence: real("effective_confidence"),
  agreement: text("agreement"),
  operationId: text("operation_id"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("ci_evidence_stage_effective_idx").on(table.effectiveSlug),
]);

// Onboarding (migration 0033): competitor candidates from discovery, deduplicated by domain.
export const ciCompetitorCandidates = sqliteTable("ci_competitor_candidates", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  normalizedDomain: text("normalized_domain").notNull(),
  websiteUrl: text("website_url").notNull(),
  methodsJson: text("methods_json").notNull().default("[]"),
  occurrenceCount: integer("occurrence_count").notNull().default(1),
  citationsJson: text("citations_json").notNull().default("[]"),
  state: text("state").notNull().default("suggested"),
  companyId: text("company_id").references(() => ciCompanies.id),
  operationId: text("operation_id").references(() => ciOperations.id),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
  relevanceScore: integer("relevance_score"),
  relevanceReason: text("relevance_reason"),
}, (table) => [
  uniqueIndex("ci_competitor_candidates_domain_idx").on(table.normalizedDomain),
  index("ci_competitor_candidates_state_idx").on(table.state, table.createdAt),
]);

// Single row (id = 1); the five onboarding checks are recomputed from stored records.
export const ciOnboardingState = sqliteTable("ci_onboarding_state", {
  id: integer("id").primaryKey(),
  stepsJson: text("steps_json").notNull().default("{}"),
  completedAt: text("completed_at"),
  updatedAt: text("updated_at").notNull(),
  discoveryJson: text("discovery_json").notNull().default("{}"),
});
export const ciProfileProposalRuns = sqliteTable("ci_profile_proposal_runs", {
  id: text("id").primaryKey(),
  operationId: text("operation_id").notNull(),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  annotationId: text("annotation_id").references(() => ciAnnotations.id),
  userContext: text("user_context"),
  companyUpdatedAt: text("company_updated_at").notNull(),
  version: integer("version").notNull(),
  status: text("status").notNull(),
  taskId: text("task_id"),
  feedbackToken: text("feedback_token"),
  providerId: text("provider_id"),
  modelId: text("model_id"),
  policyVersion: text("policy_version"),
  instructionVersion: text("instruction_version").notNull(),
  schemaVersion: text("schema_version").notNull(),
  safeErrorCode: text("safe_error_code"),
  unresolvedReason: text("unresolved_reason"),
  reviewOutcome: text("review_outcome"),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at"),
}, (table) => [
  uniqueIndex("ci_profile_proposal_version_idx").on(table.evidenceId, table.version),
  index("ci_profile_proposal_company_idx").on(table.companyId, table.status, table.createdAt),
]);

export const ciProfileFieldProvenance = sqliteTable("ci_profile_field_provenance", {
  id: text("id").primaryKey(),
  revisionId: text("revision_id").notNull().references(() => ciCompanyProfileRevisions.id),
  companyId: text("company_id").notNull().references(() => ciCompanies.id),
  fieldName: text("field_name").notNull(),
  evidenceId: text("evidence_id").notNull().references(() => ciEvidence.id),
  proposalRunId: text("proposal_run_id").notNull().references(() => ciProfileProposalRuns.id),
  suggestionId: text("suggestion_id").notNull().references(() => ciCompanyFieldSuggestions.id),
  appliedValueJson: text("applied_value_json").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("ci_profile_field_provenance_evidence_idx").on(table.evidenceId, table.fieldName),
]);

export const emailIntakeIngestions = sqliteTable("ei_ingestions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  sourceType: text("source_type").notNull(),
  sourceChecksum: text("source_checksum").notNull(),
  sourceBytes: integer("source_bytes").notNull(),
  rawSourceText: text("raw_source_text").notNull(),
  forwardingSenderRaw: text("forwarding_sender_raw").notNull(),
  forwardingSenderNormalized: text("forwarding_sender_normalized").notNull(),
  inboundRecipient: text("inbound_recipient").notNull(),
  receivedAt: text("received_at").notNull(),
  status: text("status").notNull(),
  quarantineReason: text("quarantine_reason"),
  failureCode: text("failure_code"),
  failureMessageSafe: text("failure_message_safe"),
  processingAttempts: integer("processing_attempts").notNull().default(0),
  lastProcessingAt: text("last_processing_at"),
  ...timestamps,
}, (table) => [
  uniqueIndex("ei_ingestions_user_source_idx").on(table.userId, table.sourceChecksum),
  index("ei_ingestions_status_idx").on(table.userId, table.status, table.receivedAt),
]);

export const emailIntakeEmails = sqliteTable("ei_emails", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  ingestionId: text("ingestion_id").notNull().references(() => emailIntakeIngestions.id),
  originalMessageId: text("original_message_id"),
  subjectRaw: text("subject_raw"),
  subjectNormalized: text("subject_normalized"),
  sentAt: text("sent_at"),
  receivedAt: text("received_at").notNull(),
  originalSenderName: text("original_sender_name"),
  originalSenderEmailRaw: text("original_sender_email_raw"),
  originalSenderEmailNormalized: text("original_sender_email_normalized"),
  bodyText: text("body_text"),
  bodyContentHash: text("body_content_hash").notNull(),
  deduplicationFingerprint: text("deduplication_fingerprint").notNull(),
  parsingStatus: text("parsing_status").notNull(),
  overallConfidence: real("overall_confidence").notNull(),
  duplicateOfEmailId: text("duplicate_of_email_id"),
  hasAttachments: integer("has_attachments", { mode: "boolean" }).notNull().default(false),
  ...timestamps,
}, (table) => [
  uniqueIndex("ei_emails_ingestion_idx").on(table.ingestionId),
  index("ei_emails_fingerprint_idx").on(table.userId, table.deduplicationFingerprint),
  index("ei_emails_status_idx").on(table.userId, table.parsingStatus, table.receivedAt),
]);

export const emailIntakeParticipants = sqliteTable("ei_participants", {
  id: text("id").primaryKey(),
  emailId: text("email_id").notNull().references(() => emailIntakeEmails.id),
  userId: text("user_id").notNull(),
  role: text("role").notNull(),
  displayName: text("display_name"),
  emailRaw: text("email_raw").notNull(),
  emailNormalized: text("email_normalized").notNull(),
  position: integer("position").notNull(),
  confidence: real("confidence").notNull(),
  source: text("source").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("ei_participants_email_idx").on(table.emailId, table.role, table.position)]);

export const emailIntakeAnnotations = sqliteTable("ei_annotations", {
  id: text("id").primaryKey(),
  emailId: text("email_id").notNull().references(() => emailIntakeEmails.id),
  userId: text("user_id").notNull(),
  noteText: text("note_text").notNull(),
  noteContentHash: text("note_content_hash").notNull(),
  source: text("source").notNull(),
  ...timestamps,
}, (table) => [index("ei_annotations_email_idx").on(table.emailId, table.createdAt)]);

export const emailIntakeFieldCandidates = sqliteTable("ei_field_candidates", {
  id: text("id").primaryKey(),
  emailId: text("email_id").notNull().references(() => emailIntakeEmails.id),
  fieldName: text("field_name").notNull(),
  candidateValueJson: text("candidate_value_json").notNull(),
  confidence: real("confidence").notNull(),
  source: text("source").notNull(),
  isSelected: integer("is_selected", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("ei_candidates_email_idx").on(table.emailId, table.fieldName, table.isSelected)]);

export const emailIntakeCorrections = sqliteTable("ei_corrections", {
  id: text("id").primaryKey(),
  emailId: text("email_id").notNull().references(() => emailIntakeEmails.id),
  userId: text("user_id").notNull(),
  fieldName: text("field_name").notNull(),
  oldValueJson: text("old_value_json").notNull(),
  newValueJson: text("new_value_json").notNull(),
  reason: text("reason"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("ei_corrections_email_idx").on(table.emailId, table.createdAt)]);

export const emailIntakeProcessingJobs = sqliteTable("ei_processing_jobs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  emailId: text("email_id").references(() => emailIntakeEmails.id),
  ingestionId: text("ingestion_id").notNull().references(() => emailIntakeIngestions.id),
  jobType: text("job_type").notNull(),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  availableAt: text("available_at").notNull(),
  startedAt: text("started_at"),
  completedAt: text("completed_at"),
  failureCode: text("failure_code"),
  failureMessageSafe: text("failure_message_safe"),
  ...timestamps,
}, (table) => [index("ei_jobs_status_idx").on(table.status, table.availableAt)]);

export const emailIntakeCollections = sqliteTable("ei_collections", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  ...timestamps,
}, (table) => [uniqueIndex("ei_collections_user_name_idx").on(table.userId, table.name)]);

export const emailIntakeCollectionEmails = sqliteTable("ei_collection_emails", {
  collectionId: text("collection_id").notNull().references(() => emailIntakeCollections.id),
  emailId: text("email_id").notNull().references(() => emailIntakeEmails.id),
  addedBy: text("added_by").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
