export const taskKinds = [
  "classification",
  "extraction",
  "summarization",
  "comparison",
  "ranking",
  "reasoning",
  "generation",
  "translation",
  "verification",
  "research_synthesis",
  "embedding",
  "reranking",
  "other",
] as const;

export type TaskKind = (typeof taskKinds)[number];
export type QualityTier = "economy" | "standard" | "high" | "critical";
export type LatencyPreference = "interactive" | "normal" | "background";
export type DataSensitivity = "public" | "internal" | "confidential" | "restricted";
export type ProviderRetentionMode =
  | "provider_default"
  | "modified_abuse_monitoring"
  | "zero_data_retention"
  | "contractual";
export type OutputFormat = "text" | "json" | "structured";
export type AttemptType =
  | "primary"
  | "same_model_retry"
  | "fallback"
  | "quality_escalation"
  | "repair"
  | "semantic_validation";
export type FailureType =
  | "timeout"
  | "rate_limit"
  | "temporary_provider_failure"
  | "subrequest_limit"
  | "authentication_failure"
  | "request_rejected"
  | "refusal"
  | "invalid_provider_response"
  | "invalid_json"
  | "schema_validation"
  | "incomplete_output"
  | "module_validation";

export interface RetryPolicy {
  maxTotalAttempts: number;
  maxAttemptsPerModel: number;
  maxDistinctModels: number;
  allowSameModelRetry: boolean;
  allowFallbackModel: boolean;
  allowQualityEscalation: boolean;
  allowRepairAttempt: boolean;
  preferFallbackOnTimeout?: boolean;
  retryableFailureTypes: FailureType[];
  maxCumulativeCostUsd?: number;
  maxCumulativeLatencyMs?: number;
  maxAttemptLatencyMs?: number;
  minFallbackReserveMs?: number;
}

export interface TaskValidationConfig {
  requireNonEmpty?: boolean;
  schema?: unknown;
  requiredFields?: string[];
  minimumLength?: number;
  maximumLength?: number;
  allowedValues?: string[];
  citationRequirement?: "none" | "optional" | "required";
  customValidatorId?: string;
  customValidator?: (output: unknown) => {
    passed: boolean;
    message?: string;
    warning?: boolean;
  };
  semanticValidation?: {
    enabled: boolean;
    validatorTaskKind?: TaskKind;
    maxAdditionalCostUsd?: number;
  };
}

export interface AiWorkflowContext {
  workflowId: string;
  parentTaskId?: string;
  stepName?: string;
  stepNumber?: number;
  totalExpectedSteps?: number;
  cumulativeCostUsd?: number;
  workflowCostLimitUsd?: number;
}

export interface AiTaskRequest<TInput = unknown> {
  taskId: string;
  projectId?: string;
  moduleId: string;
  /** Stable workload/framework tag when module + generic task kind is ambiguous. */
  frameworkId?: string;
  workflowId?: string;
  workflowContext?: AiWorkflowContext;
  taskKind: TaskKind;
  input: TInput;
  instructions: string;
  outputSchema?: unknown;
  outputFormat?: OutputFormat;
  qualityTier?: QualityTier;
  latencyPreference?: LatencyPreference;
  dataSensitivity?: DataSensitivity;
  estimatedInputTokens?: number;
  expectedOutputTokens?: number;
  maxCostUsd?: number;
  maxLatencyMs?: number;
  requiresTools?: string[];
  requiresVision?: boolean;
  requiresLongContext?: boolean;
  requiresJsonSchema?: boolean;
  requiresCitations?: boolean;
  preferredProviders?: string[];
  excludedProviders?: string[];
  preferredModels?: string[];
  excludedModels?: string[];
  policyTags?: string[];
  validation?: TaskValidationConfig;
  retryPolicyOverride?: Partial<RetryPolicy>;
  metadata?: Record<string, unknown>;
}

export interface NormalizedAiTaskRequest<TInput = unknown>
  extends Omit<
    AiTaskRequest<TInput>,
    | "projectId"
    | "workflowId"
    | "outputFormat"
    | "qualityTier"
    | "latencyPreference"
    | "dataSensitivity"
    | "estimatedInputTokens"
    | "expectedOutputTokens"
    | "maxCostUsd"
    | "maxLatencyMs"
    | "requiresTools"
    | "requiresVision"
    | "requiresLongContext"
    | "requiresJsonSchema"
    | "requiresCitations"
    | "preferredProviders"
    | "excludedProviders"
    | "preferredModels"
    | "excludedModels"
    | "policyTags"
    | "validation"
    | "metadata"
  > {
  projectId: string;
  workflowId: string;
  outputFormat: OutputFormat;
  qualityTier: QualityTier;
  latencyPreference: LatencyPreference;
  dataSensitivity: DataSensitivity;
  estimatedInputTokens: number;
  expectedOutputTokens: number;
  maxCostUsd: number;
  maxLatencyMs: number;
  requiresTools: string[];
  requiresVision: boolean;
  requiresLongContext: boolean;
  requiresJsonSchema: boolean;
  requiresCitations: boolean;
  preferredProviders: string[];
  excludedProviders: string[];
  preferredModels: string[];
  excludedModels: string[];
  policyTags: string[];
  validation: TaskValidationConfig;
  metadata: Record<string, unknown>;
}

export interface ModelProfile {
  providerId: string;
  modelId: string;
  displayName: string;
  enabled: boolean;
  effectiveFrom: string;
  effectiveTo?: string;
  capabilities: {
    text: boolean;
    vision: boolean;
    embeddings: boolean;
    reranking?: boolean;
    tools: boolean;
    supportedTools?: string[];
    jsonMode: boolean;
    jsonSchema: boolean;
    citations: boolean;
    longContext: boolean;
  };
  supportedTaskKinds: TaskKind[];
  contextWindowTokens?: number;
  maxOutputTokens?: number;
  dataPolicy: {
    allowedSensitivityLevels: DataSensitivity[];
    region?: string;
    confidentialDataApproval?: {
      retentionMode: ProviderRetentionMode;
      approvalReference: string;
    };
  };
  operationalProfile: {
    expectedLatencyMs?: number;
    timeoutMs: number;
    concurrencyLimit?: number;
  };
  costProfile: {
    inputUsdPerMillionTokens?: number;
    cachedInputUsdPerMillionTokens?: number;
    outputUsdPerMillionTokens?: number;
    fixedRequestCostUsd?: number;
  };
  baselineScores: {
    reasoning: number;
    extraction: number;
    summarization: number;
    structuredOutput: number;
    instructionFollowing: number;
    speed: number;
    reliability: number;
  };
  tags?: string[];
}

export interface RoutingScoreWeights {
  capabilityFit: number;
  expectedQuality: number;
  historicalSuccess: number;
  structuredOutputReliability: number;
  costEfficiency: number;
  latencyFit: number;
  operationalReliability: number;
  modulePreference: number;
  explorationValue: number;
}

export interface ModuleAiPolicy {
  moduleId: string;
  allowedTaskKinds?: TaskKind[];
  defaultQualityTier?: QualityTier;
  defaultMaxCostUsd?: number;
  defaultLatencyPreference?: LatencyPreference;
  preferredProviders?: string[];
  excludedProviders?: string[];
  preferredModels?: string[];
  excludedModels?: string[];
  providerApprovalRequiredFor?: DataSensitivity[];
  policyTags?: string[];
  retryPolicy?: Partial<RetryPolicy>;
  scoreWeightOverrides?: Partial<RoutingScoreWeights>;
}

export interface ProviderHealth {
  providerId: string;
  status: "healthy" | "degraded" | "unavailable";
  score: number;
  recentTimeoutRate?: number;
  recentErrorRate?: number;
  recentRateLimitRate?: number;
  averageLatencyMs?: number;
  lastSuccessfulRequestAt?: string;
  /** After a rate limit, routing prefers other providers until this time (ISO). */
  rateLimitedUntil?: string;
  checkedAt: string;
}

export interface PerformanceEvidence {
  sampleCount: number;
  successCount: number;
  schemaPassCount: number;
  acceptedWithoutEditsCount: number;
  rejectionCount: number;
  averageQualityScore?: number;
  timeoutCount: number;
  providerErrorCount: number;
  averageCostUsd?: number;
  averageLatencyMs?: number;
  mostRecentObservationAt?: string;
}

export interface CandidateScore {
  providerId: string;
  modelId: string;
  eligible: boolean;
  exclusionReasons: string[];
  componentScores: {
    capabilityFit: number;
    expectedQuality: number;
    historicalSuccess: number;
    structuredOutputReliability: number;
    costEfficiency: number;
    latencyFit: number;
    operationalReliability: number;
    modulePreference: number;
    explorationValue: number;
  };
  estimatedCostUsd?: number;
  estimatedLatencyMs?: number;
  totalScore?: number;
  feedbackAdjustment?: number;
}

export interface ExecutionPlan {
  taskId: string;
  selectedCandidate: { providerId: string; modelId: string };
  fallbackCandidates: Array<{ providerId: string; modelId: string }>;
  retryPolicy: RetryPolicy;
  validationPlan: TaskValidationConfig;
  estimatedPrimaryCostUsd?: number;
  maximumPlannedCostUsd?: number;
  routingReasonCode: string;
  routingExplanation: string;
}

export interface ValidationCheckResult {
  check: string;
  passed: boolean;
  message?: string;
  severity?: "error" | "warning";
}

export interface TaskAttemptSummary {
  attemptNumber: number;
  attemptType: AttemptType;
  providerId: string;
  modelId: string;
  status: "success" | "timeout" | "provider_error" | "invalid_response";
  validationPassed: boolean;
  estimatedCostUsd?: number;
  providerReportedCostUsd?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  latencyMs: number;
  failureCategory?: string;
  retryReason?: string;
  providerErrorCode?: string;
  safeErrorMessage?: string;
  providerRequestId?: string;
  responseCategory?: string;
  validationCategory?: string;
}

export interface AiTaskResult<TOutput = unknown> {
  taskId: string;
  moduleId: string;
  status: "completed" | "completed_with_warnings" | "unresolved" | "rejected" | "failed";
  output?: TOutput;
  warnings?: string[];
  selectedProviderId?: string;
  selectedModelId?: string;
  attempts: TaskAttemptSummary[];
  validation: { passed: boolean; checks: ValidationCheckResult[] };
  routing: { policyVersion: string; reasonCode: string; explanation: string };
  usage: {
    inputTokens?: number;
    cachedInputTokens?: number;
    outputTokens?: number;
    estimatedCostUsd?: number;
    providerReportedCostUsd?: number;
    latencyMs: number;
  };
  unresolvedReason?: string;
  failureCode?: FailureCode;
  feedbackToken?: string;
}

export type FeedbackOutcome =
  | "accepted"
  | "accepted_with_edits"
  | "rejected"
  | "superseded"
  | "not_reviewed";

export type FeedbackReasonCode =
  | "factually_incorrect"
  | "unsupported_claims"
  | "missed_key_signal"
  | "poor_prioritization"
  | "too_verbose"
  | "too_shallow"
  | "wrong_format"
  | "schema_failure"
  | "duplicative"
  | "not_actionable"
  | "tone_mismatch"
  | "other";

export interface AiTaskFeedback {
  taskId: string;
  feedbackToken: string;
  moduleId: string;
  outcome: FeedbackOutcome;
  scores?: {
    correctness?: number;
    completeness?: number;
    usefulness?: number;
    formatCompliance?: number;
  };
  reasonCodes?: FeedbackReasonCode[];
  editedOutputProvided?: boolean;
  editDistanceEstimate?: number;
  comments?: string;
  metadata?: Record<string, unknown>;
}

export interface RoutingDecisionRecord {
  taskId: string;
  moduleId: string;
  frameworkId?: string;
  taskKind: TaskKind;
  qualityTier: QualityTier;
  policyVersion: string;
  normalizedConstraints: Record<string, unknown>;
  candidates: CandidateScore[];
  plan?: ExecutionPlan;
  attempts: TaskAttemptSummary[];
  finalStatus?: AiTaskResult["status"];
  finalFailureCode?: FailureCode;
  totalEstimatedCostUsd?: number;
  totalReportedCostUsd?: number;
  totalLatencyMs?: number;
  feedback?: Omit<AiTaskFeedback, "feedbackToken">;
  createdAt: string;
  completedAt?: string;
}

export type FailureCode =
  | "NO_ELIGIBLE_MODEL"
  | "TASK_VALIDATION_FAILED"
  | "CONTEXT_LIMIT_EXCEEDED"
  | "TASK_BUDGET_EXCEEDED"
  | "WORKFLOW_BUDGET_EXCEEDED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_RATE_LIMIT"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_AUTH_ERROR"
  | "PROVIDER_REQUEST_REJECTED"
  | "OUTPUT_PARSE_FAILED"
  | "OUTPUT_SCHEMA_FAILED"
  | "OUTPUT_QUALITY_FAILED"
  | "RETRY_LIMIT_REACHED"
  | "CUMULATIVE_COST_LIMIT_REACHED"
  | "CUMULATIVE_LATENCY_LIMIT_REACHED"
  | "DATA_POLICY_RESTRICTION"
  | "TELEMETRY_WRITE_FAILED";
