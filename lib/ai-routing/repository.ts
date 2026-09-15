import type {
  AiTaskFeedback,
  AiTaskResult,
  CandidateScore,
  ExecutionPlan,
  ModelProfile,
  NormalizedAiTaskRequest,
  PerformanceEvidence,
  RoutingDecisionRecord,
  TaskAttemptSummary,
} from "./contracts";
import type { PerformanceEvidenceReader } from "./candidate-selector";

export interface StartRunInput {
  task: NormalizedAiTaskRequest;
  policyVersion: string;
  candidates: CandidateScore[];
  plan?: ExecutionPlan;
  feedbackTokenHash: string;
}

export interface RecordAttemptInput {
  taskId: string;
  summary: TaskAttemptSummary;
  candidateScore?: CandidateScore;
  routingReason: string;
  validationChecks: AiTaskResult["validation"]["checks"];
  startedAt: string;
  completedAt: string;
}

export interface RoutingRepository extends PerformanceEvidenceReader {
  startRun(input: StartRunInput): Promise<void>;
  recordAttempt(input: RecordAttemptInput): Promise<void>;
  completeRun(taskId: string, result: AiTaskResult): Promise<void>;
  verifyFeedbackToken(
    taskId: string,
    moduleId: string,
    feedbackTokenHash: string,
  ): Promise<boolean>;
  saveFeedback(feedback: AiTaskFeedback): Promise<void>;
  explainRouting(taskId: string): Promise<RoutingDecisionRecord | null>;
}

export async function hashFeedbackToken(token: string) {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type MemoryRun = {
  record: RoutingDecisionRecord;
  feedbackTokenHash: string;
  plan?: ExecutionPlan;
};

export class InMemoryRoutingRepository implements RoutingRepository {
  readonly runs = new Map<string, MemoryRun>();
  readonly feedback: AiTaskFeedback[] = [];

  async startRun(input: StartRunInput) {
    if (this.runs.has(input.task.taskId)) throw new Error("Task ID already exists");
    this.runs.set(input.task.taskId, {
      feedbackTokenHash: input.feedbackTokenHash,
      plan: input.plan,
      record: {
        taskId: input.task.taskId,
        moduleId: input.task.moduleId,
        frameworkId: input.task.frameworkId,
        taskKind: input.task.taskKind,
        qualityTier: input.task.qualityTier,
        policyVersion: input.policyVersion,
        normalizedConstraints: safeConstraints(input.task),
        candidates: structuredClone(input.candidates),
        plan: input.plan ? structuredClone(input.plan) : undefined,
        attempts: [],
        createdAt: new Date().toISOString(),
      },
    });
  }

  async recordAttempt(input: RecordAttemptInput) {
    const run = this.runs.get(input.taskId);
    if (!run) throw new Error("Task run not found");
    run.record.attempts.push(structuredClone(input.summary));
  }

  async completeRun(taskId: string, result: AiTaskResult) {
    const run = this.runs.get(taskId);
    if (!run) throw new Error("Task run not found");
    run.record.finalStatus = result.status;
    run.record.finalFailureCode = result.failureCode;
    run.record.totalEstimatedCostUsd = result.usage.estimatedCostUsd;
    run.record.totalReportedCostUsd = result.usage.providerReportedCostUsd;
    run.record.totalLatencyMs = result.usage.latencyMs;
    run.record.completedAt = new Date().toISOString();
  }

  async verifyFeedbackToken(taskId: string, moduleId: string, feedbackTokenHash: string) {
    const run = this.runs.get(taskId);
    return (
      !!run &&
      run.record.moduleId === moduleId &&
      run.feedbackTokenHash === feedbackTokenHash
    );
  }

  async saveFeedback(feedback: AiTaskFeedback) {
    this.feedback.push(structuredClone(feedback));
    const run = this.runs.get(feedback.taskId);
    if (run) {
      const safeFeedback = {
        taskId: feedback.taskId,
        moduleId: feedback.moduleId,
        outcome: feedback.outcome,
        scores: feedback.scores,
        reasonCodes: feedback.reasonCodes,
        editedOutputProvided: feedback.editedOutputProvided,
        editDistanceEstimate: feedback.editDistanceEstimate,
        comments: feedback.comments,
        metadata: feedback.metadata,
      };
      run.record.feedback = structuredClone(safeFeedback);
    }
  }

  async explainRouting(taskId: string) {
    const record = this.runs.get(taskId)?.record;
    return record ? structuredClone(record) : null;
  }

  async getPerformanceEvidence(
    task: NormalizedAiTaskRequest,
    model: ModelProfile,
  ): Promise<PerformanceEvidence | null> {
    const matching = [...this.runs.values()].filter(
      ({ record }) =>
        record.moduleId === task.moduleId &&
        record.taskKind === task.taskKind &&
        record.qualityTier === task.qualityTier &&
        record.attempts.some(
          (attempt) =>
            attempt.providerId === model.providerId && attempt.modelId === model.modelId,
        ),
    );
    if (!matching.length) return null;
    const modelAttempts = matching.flatMap(({ record }) =>
      record.attempts.filter(
        (attempt) =>
          attempt.providerId === model.providerId && attempt.modelId === model.modelId,
      ),
    );
    const feedback = matching.flatMap(({ record }) => (record.feedback ? [record.feedback] : []));
    const qualityScores = feedback.flatMap((item) =>
      Object.values(item.scores ?? {}).filter((score): score is number => typeof score === "number"),
    );
    return {
      sampleCount: matching.length,
      successCount: matching.filter(
        ({ record }) =>
          record.finalStatus === "completed" ||
          record.finalStatus === "completed_with_warnings",
      ).length,
      schemaPassCount: modelAttempts.filter((attempt) => attempt.validationPassed).length,
      acceptedWithoutEditsCount: feedback.filter((item) => item.outcome === "accepted").length,
      rejectionCount: feedback.filter((item) => item.outcome === "rejected").length,
      averageQualityScore: qualityScores.length
        ? qualityScores.reduce((sum, score) => sum + score, 0) / qualityScores.length
        : undefined,
      timeoutCount: modelAttempts.filter((attempt) => attempt.status === "timeout").length,
      providerErrorCount: modelAttempts.filter(
        (attempt) => attempt.status === "provider_error",
      ).length,
      averageCostUsd: average(
        modelAttempts.flatMap((attempt) =>
          attempt.estimatedCostUsd == null ? [] : [attempt.estimatedCostUsd],
        ),
      ),
      averageLatencyMs: average(modelAttempts.map((attempt) => attempt.latencyMs)),
      mostRecentObservationAt: matching
        .map(({ record }) => record.completedAt ?? record.createdAt)
        .sort()
        .at(-1),
    };
  }
}

function average(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
}

export function safeConstraints(task: NormalizedAiTaskRequest): Record<string, unknown> {
  return {
    frameworkId: task.frameworkId,
    taskKind: task.taskKind,
    outputFormat: task.outputFormat,
    qualityTier: task.qualityTier,
    latencyPreference: task.latencyPreference,
    dataSensitivity: task.dataSensitivity,
    estimatedInputTokens: task.estimatedInputTokens,
    expectedOutputTokens: task.expectedOutputTokens,
    maxCostUsd: task.maxCostUsd,
    maxLatencyMs: task.maxLatencyMs,
    requiresTools: task.requiresTools,
    requiresVision: task.requiresVision,
    requiresLongContext: task.requiresLongContext,
    requiresJsonSchema: task.requiresJsonSchema,
    requiresCitations: task.requiresCitations,
    preferredProviders: task.preferredProviders,
    excludedProviders: task.excludedProviders,
    preferredModels: task.preferredModels,
    excludedModels: task.excludedModels,
    policyTags: task.policyTags,
    workflowCostLimitUsd: task.workflowContext?.workflowCostLimitUsd,
    cumulativeWorkflowCostUsd: task.workflowContext?.cumulativeCostUsd,
  };
}
