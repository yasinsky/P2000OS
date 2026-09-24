import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { BasicTracerProvider, type SpanExporter } from "@opentelemetry/sdk-trace-base";
import { LangfuseClient } from "@langfuse/client";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import {
  createTraceId,
  propagateAttributes,
  setLangfuseTracerProvider,
  startObservation,
  type LangfuseSpan,
} from "@langfuse/tracing";
import { buildTaskPrompt } from "../ai-providers/provider-utils";
import type { AiTaskFeedback, NormalizedAiTaskRequest } from "../ai-routing/contracts";
import type { AiAttemptTrace, AiTaskTrace, AiTaskTracer } from "./task-tracing";

export interface LangfuseTracingConfig {
  publicKey: string;
  secretKey: string;
  baseUrl?: string;
  environment?: string;
  release?: string;
  /** Keeps the Worker alive until spans/scores are exported (Cloudflare `waitUntil`). */
  waitUntil?: (promise: Promise<unknown>) => void;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
  [/\b(?:sk|pk|rk)-(?:lf-|ant-|proj-)?[A-Za-z0-9_-]{16,}\b/g, "[redacted-key]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[redacted-jwt]"],
];

/** Masks credentials that could leak through prompts, provider errors, or payloads. */
export function maskSecrets(data: unknown): unknown {
  if (typeof data === "string") {
    return SECRET_PATTERNS.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), data);
  }
  if (Array.isArray(data)) return data.map(maskSecrets);
  if (data && typeof data === "object") {
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, maskSecrets(value)]));
  }
  return data;
}

function randomSpanId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Deterministic so feedback submitted later by taskId lands on the same trace. */
export function langfuseTraceIdForTask(taskId: string) {
  return createTraceId(`ai-task:${taskId}`);
}

/** Stable, low-cardinality trace name: `<module>.<workflow step or task kind>`. */
export function langfuseTraceName(task: NormalizedAiTaskRequest) {
  return `${task.moduleId}.${task.workflowContext?.stepName ?? task.frameworkId ?? task.taskKind}`;
}

function propagatedMetadata(task: NormalizedAiTaskRequest) {
  const entries: Record<string, string | undefined> = {
    task_id: task.taskId,
    project_id: task.projectId,
    module_id: task.moduleId,
    framework_id: task.frameworkId,
    task_kind: task.taskKind,
    quality_tier: task.qualityTier,
    data_sensitivity: task.dataSensitivity,
    latency_preference: task.latencyPreference,
    parent_task_id: task.workflowContext?.parentTaskId,
  };
  return Object.fromEntries(
    Object.entries(entries)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0)
      .map(([key, value]) => [key, value.slice(0, 200)]),
  );
}

function generationInput(request: Parameters<AiTaskTrace["startAttempt"]>[0]["request"]) {
  if (request.model.capabilities.embeddings) return request.input;
  return [
    ...(request.systemInstructions ? [{ role: "system", content: request.systemInstructions }] : []),
    { role: "user", content: buildTaskPrompt(request) },
  ];
}

function generationOutput(invocation: Parameters<AiAttemptTrace["end"]>[0]["invocation"], embeddings: boolean) {
  if (embeddings) {
    const vectors = Array.isArray(invocation.parsedOutput) ? invocation.parsedOutput as unknown[] : [];
    // Raw vectors are large and unreadable; record their shape instead.
    return { vectors: vectors.length, dimensions: Array.isArray(vectors[0]) ? vectors[0].length : undefined };
  }
  return invocation.parsedOutput ?? invocation.rawOutput;
}

function usageDetails(invocation: Parameters<AiAttemptTrace["end"]>[0]["invocation"]) {
  const usage: Record<string, number> = {};
  if (invocation.inputTokens != null) usage.input = invocation.inputTokens;
  if (invocation.cachedInputTokens) usage.cache_read_input_tokens = invocation.cachedInputTokens;
  if (invocation.outputTokens != null) usage.output = invocation.outputTokens;
  return Object.keys(usage).length ? usage : undefined;
}

class LangfuseTaskTrace implements AiTaskTrace {
  private selection?: LangfuseSpan;
  ended = false;

  constructor(private readonly root: LangfuseSpan, task: NormalizedAiTaskRequest) {
    this.selection = root.startObservation("select-model", {
      input: {
        taskKind: task.taskKind,
        qualityTier: task.qualityTier,
        latencyPreference: task.latencyPreference,
        dataSensitivity: task.dataSensitivity,
        maxCostUsd: task.maxCostUsd,
        maxLatencyMs: task.maxLatencyMs,
        requiresJsonSchema: task.requiresJsonSchema,
        requiresLongContext: task.requiresLongContext,
        requiresVision: task.requiresVision,
        preferredProviders: task.preferredProviders,
        preferredModels: task.preferredModels,
      },
    });
  }

  recordRouting(input: Parameters<AiTaskTrace["recordRouting"]>[0]) {
    const eligible = input.candidates.filter((candidate) => candidate.eligible);
    this.selection
      ?.update({
        output: {
          selected: input.plan?.selectedCandidate ?? null,
          fallbacks: input.plan?.fallbackCandidates ?? [],
          reasonCode: input.reasonCode,
          explanation: input.explanation,
          candidates: input.candidates.map((candidate) => ({
            model: `${candidate.providerId}/${candidate.modelId}`,
            eligible: candidate.eligible,
            totalScore: candidate.totalScore,
            estimatedCostUsd: candidate.estimatedCostUsd,
            estimatedLatencyMs: candidate.estimatedLatencyMs,
            exclusionReasons: candidate.exclusionReasons.length ? candidate.exclusionReasons : undefined,
          })),
        },
        metadata: { eligible_candidates: eligible.length, total_candidates: input.candidates.length },
        level: input.plan ? "DEFAULT" : "WARNING",
        statusMessage: input.plan ? undefined : input.explanation,
      })
      .end();
    this.selection = undefined;
  }

  startAttempt(input: Parameters<AiTaskTrace["startAttempt"]>[0]): AiAttemptTrace {
    const { request } = input;
    const embeddings = request.model.capabilities.embeddings;
    const attributes = {
      model: request.model.modelId,
      input: generationInput(request),
      modelParameters: Object.fromEntries(
        Object.entries({
          max_output_tokens: request.maxOutputTokens,
          temperature: request.temperature,
          reasoning_effort: request.reasoningEffort,
          output_format: request.outputFormat,
          timeout_ms: request.timeoutMs,
        } as Record<string, string | number | undefined>).filter(
          (entry): entry is [string, string | number] => entry[1] != null,
        ),
      ),
      metadata: {
        provider_id: request.model.providerId,
        attempt_number: input.attemptNumber,
        attempt_type: input.attemptType,
        retry_reason: input.retryReason,
      },
    };
    const generation = embeddings
      ? this.root.startObservation("embed-inputs", attributes, { asType: "embedding" })
      : this.root.startObservation(
          input.attemptType === "repair" ? "repair-output" : "generate-output",
          attributes,
          { asType: "generation" },
        );
    const root = this.root;
    return {
      end({ invocation, estimatedCostUsd, validation }) {
        const failed = invocation.status !== "success";
        generation
          .update({
            model: invocation.modelId,
            output: generationOutput(invocation, embeddings),
            usageDetails: usageDetails(invocation),
            // App cost profiles are the billing source of truth (Cost Lab); keep Langfuse in sync.
            costDetails: estimatedCostUsd != null ? { total: estimatedCostUsd } : undefined,
            level: failed ? "ERROR" : "DEFAULT",
            statusMessage: failed ? invocation.errorMessage ?? invocation.errorCode : undefined,
            metadata: {
              status: invocation.status,
              finish_reason: invocation.finishReason,
              error_code: invocation.errorCode,
              provider_request_id: invocation.providerRequestId,
              reasoning_tokens: invocation.reasoningTokens,
              provider_reported_cost_usd: invocation.providerReportedCostUsd,
              latency_ms: invocation.latencyMs,
            },
          })
          .end();
        root
          .startObservation(
            "validate-output",
            {
              input: { attemptNumber: input.attemptNumber, attemptType: input.attemptType },
              output: {
                passed: validation.passed,
                failureType: validation.failureType,
                responseCategory: validation.responseCategory,
                validationCategory: validation.validationCategory,
                checks: validation.checks,
              },
              level: validation.passed ? "DEFAULT" : "WARNING",
              statusMessage: validation.passed
                ? undefined
                : validation.checks.findLast((check) => !check.passed)?.message ?? validation.failureType,
            },
            { asType: "evaluator" },
          )
          .end();
      },
    };
  }

  end(result: Parameters<AiTaskTrace["end"]>[0]) {
    if (this.ended) return;
    this.ended = true;
    this.selection?.end();
    const succeeded = result.status === "completed" || result.status === "completed_with_warnings";
    this.root
      .update({
        output: succeeded
          ? result.output
          : { status: result.status, failureCode: result.failureCode, unresolvedReason: result.unresolvedReason },
        level: succeeded ? (result.warnings?.length ? "WARNING" : "DEFAULT") : "ERROR",
        statusMessage: succeeded ? result.warnings?.join(" ") : result.unresolvedReason,
        metadata: {
          status: result.status,
          selected_model: result.selectedModelId
            ? `${result.selectedProviderId}/${result.selectedModelId}`
            : undefined,
          attempts: result.attempts.length,
          routing_policy_version: result.routing.policyVersion,
          routing_reason_code: result.routing.reasonCode,
          estimated_cost_usd: result.usage.estimatedCostUsd,
          input_tokens: result.usage.inputTokens,
          cached_input_tokens: result.usage.cachedInputTokens,
          output_tokens: result.usage.outputTokens,
          failure_code: result.failureCode,
        },
      })
      .end();
  }
}

export class LangfuseAiTaskTracer implements AiTaskTracer {
  constructor(
    private readonly spanProcessor: LangfuseSpanProcessor,
    private readonly scores: LangfuseClient,
    private readonly waitUntil?: (promise: Promise<unknown>) => void,
  ) {}

  async trace<T>(task: NormalizedAiTaskRequest, run: (trace: AiTaskTrace) => Promise<T>): Promise<T> {
    let traceId: string;
    try {
      traceId = await langfuseTraceIdForTask(task.taskId);
    } catch {
      return run({ recordRouting() {}, startAttempt: () => ({ end() {} }), end() {} });
    }
    const name = langfuseTraceName(task);
    try {
      return await propagateAttributes(
        {
          traceName: name,
          sessionId: task.workflowId.slice(0, 200),
          tags: [task.moduleId, `task:${task.taskKind}`],
          metadata: propagatedMetadata(task),
        },
        async () => {
          const root = startObservation(
            name,
            {
              input: task.input,
              metadata: {
                instructions: task.instructions,
                workflow: task.workflowContext,
                ...task.metadata,
              },
            },
            { asType: "chain", parentSpanContext: { traceId, spanId: randomSpanId(), traceFlags: 1 } },
          );
          const taskTrace = new LangfuseTaskTrace(root, task);
          try {
            return await run(taskTrace);
          } catch (error) {
            if (!taskTrace.ended) {
              taskTrace.ended = true;
              root
                .update({ level: "ERROR", statusMessage: error instanceof Error ? error.message : "AI task failed" })
                .end();
            }
            throw error;
          }
        },
      );
    } finally {
      this.flush();
    }
  }

  async recordFeedback(feedback: AiTaskFeedback) {
    const traceId = await langfuseTraceIdForTask(feedback.taskId);
    const base = { traceId, comment: feedback.comments?.slice(0, 1_000) };
    this.scores.score.create({
      ...base,
      id: `${feedback.taskId}-feedback-outcome`,
      name: "feedback_outcome",
      value: feedback.outcome,
      dataType: "CATEGORICAL",
      metadata: { reason_codes: feedback.reasonCodes, edited_output: feedback.editedOutputProvided },
    });
    for (const [name, value] of Object.entries(feedback.scores ?? {})) {
      if (value == null) continue;
      this.scores.score.create({ ...base, id: `${feedback.taskId}-feedback-${name}`, name: `feedback_${name}`, value, dataType: "NUMERIC" });
    }
    this.flush();
  }

  private flush() {
    const pending = Promise.allSettled([this.spanProcessor.forceFlush(), this.scores.flush()]);
    if (this.waitUntil) this.waitUntil(pending);
  }
}

let contextManagerRegistered = false;

export function createLangfuseAiTaskTracer(
  config: LangfuseTracingConfig,
  overrides: { exporter?: SpanExporter; scores?: LangfuseClient } = {},
): LangfuseAiTaskTracer {
  if (!contextManagerRegistered) {
    // propagateAttributes() carries trace attributes through async OTel context.
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    contextManagerRegistered = true;
  }
  const spanProcessor = new LangfuseSpanProcessor({
    exporter: overrides.exporter,
    publicKey: config.publicKey,
    secretKey: config.secretKey,
    baseUrl: config.baseUrl,
    environment: config.environment,
    release: config.release,
    // Workers can't run background timers across requests; export spans as they end.
    exportMode: "immediate",
    mask: ({ data }) => maskSecrets(data),
  });
  // Isolated provider: Langfuse spans only, no global OTel side effects beyond context.
  setLangfuseTracerProvider(new BasicTracerProvider({ spanProcessors: [spanProcessor] }));
  const scores = overrides.scores ?? new LangfuseClient({
    publicKey: config.publicKey,
    secretKey: config.secretKey,
    baseUrl: config.baseUrl,
  });
  return new LangfuseAiTaskTracer(spanProcessor, scores, config.waitUntil);
}

/** Returns undefined when Langfuse is not configured, so tracing stays opt-in. */
export function langfuseConfigFromEnv(
  source: Record<string, string | undefined>,
  waitUntil?: (promise: Promise<unknown>) => void,
): LangfuseTracingConfig | undefined {
  const publicKey = source.LANGFUSE_PUBLIC_KEY?.trim();
  const secretKey = source.LANGFUSE_SECRET_KEY?.trim();
  if (!publicKey || !secretKey || source.LANGFUSE_TRACING_ENABLED === "false") return undefined;
  return {
    publicKey,
    secretKey,
    baseUrl: source.LANGFUSE_BASE_URL?.trim() || source.LANGFUSE_HOST?.trim() || undefined,
    environment: source.LANGFUSE_TRACING_ENVIRONMENT?.trim() || undefined,
    release: source.LANGFUSE_RELEASE?.trim() || undefined,
    waitUntil,
  };
}
