import type { ProviderAdapterRegistry } from "../ai-providers/registry";
import { explainNoEligibleModel } from "./no-model-reason";
import type { AiRoutingTelemetry } from "../ai-telemetry/cost-lab-adapter";
import {
  NoopAiTaskTracer,
  type AiTaskTrace,
  type AiTaskTracer,
} from "../ai-telemetry/task-tracing";
import {
  evaluateCandidates,
  type CandidateSelectionDependencies,
} from "./candidate-selector";
import type {
  AiTaskFeedback,
  AiTaskRequest,
  AiTaskResult,
  RoutingDecisionRecord,
} from "./contracts";
import { ExecutionController } from "./execution-controller";
import {
  createExecutionPlan,
  NoEligibleModelError,
} from "./execution-planner";
import type { ModelRegistry } from "./model-registry";
import type { ModulePolicyRegistry } from "./module-policy-registry";
import type { CustomValidator } from "./output-validator";
import type { ProviderHealthMonitor } from "./provider-health";
import type { ModelConcurrencyManager } from "./concurrency-manager";
import type { QuotaChecker } from "./quota-advisor";
import {
  hashFeedbackToken,
  type RoutingRepository,
} from "./repository";
import type { RoutingPolicy } from "./routing-policy";
import {
  normalizeTaskRequest,
  TaskRequestValidationError,
} from "./task-normalizer";

export interface AiReasoningRouter {
  execute<TInput, TOutput>(request: AiTaskRequest<TInput>): Promise<AiTaskResult<TOutput>>;
  submitFeedback(feedback: AiTaskFeedback): Promise<void>;
  explainRouting(taskId: string): Promise<RoutingDecisionRecord | null>;
}

export interface AiReasoningRouterDependencies {
  policy: RoutingPolicy;
  models: ModelRegistry;
  modulePolicies: ModulePolicyRegistry;
  adapters: ProviderAdapterRegistry;
  repository: RoutingRepository;
  telemetry: AiRoutingTelemetry;
  tracer?: AiTaskTracer;
  providerHealth?: CandidateSelectionDependencies["providerHealth"];
  customValidators?: Map<string, CustomValidator>;
  providerHealthMonitor?: ProviderHealthMonitor;
  concurrency?: ModelConcurrencyManager;
  quotaAdvisor?: QuotaChecker;
  economyOrder?: () => Promise<string[]>;
  now?: () => Date;
}

function invalidTaskResult<TOutput>(
  request: AiTaskRequest,
  error: TaskRequestValidationError,
  policyVersion: string,
): AiTaskResult<TOutput> {
  return {
    taskId: typeof request.taskId === "string" ? request.taskId : "invalid-task",
    moduleId: typeof request.moduleId === "string" ? request.moduleId : "unknown-module",
    status: "rejected",
    attempts: [],
    validation: {
      passed: false,
      checks: [
        {
          check: "task_request",
          passed: false,
          message: error.message,
          severity: "error",
        },
      ],
    },
    routing: {
      policyVersion,
      reasonCode: error.code,
      explanation: "The task was rejected before routing because its request contract was invalid.",
    },
    usage: { latencyMs: 0 },
    unresolvedReason: "The task request did not pass validation.",
    failureCode: "TASK_VALIDATION_FAILED",
  };
}

function validateFeedback(feedback: AiTaskFeedback) {
  if (!feedback.taskId || !feedback.moduleId || !feedback.feedbackToken) {
    throw new Error("Feedback requires taskId, moduleId, and feedbackToken");
  }
  for (const score of Object.values(feedback.scores ?? {})) {
    if (!Number.isFinite(score) || score < 1 || score > 5) {
      throw new Error("Feedback scores must be between 1 and 5");
    }
  }
  if ((feedback.comments?.length ?? 0) > 1_000) {
    throw new Error("Feedback comments must not exceed 1000 characters");
  }
  if (JSON.stringify(feedback.metadata ?? {}).length > 4_000) {
    throw new Error("Feedback metadata must not exceed 4000 serialized characters");
  }
}

export class SharedAiReasoningRouter implements AiReasoningRouter {
  private readonly controller: ExecutionController;
  private readonly tracer: AiTaskTracer;

  constructor(private readonly dependencies: AiReasoningRouterDependencies) {
    this.controller = new ExecutionController(dependencies);
    this.tracer = dependencies.tracer ?? new NoopAiTaskTracer();
  }

  async execute<TInput, TOutput>(
    request: AiTaskRequest<TInput>,
  ): Promise<AiTaskResult<TOutput>> {
    const modulePolicy = this.dependencies.modulePolicies.get(request.moduleId);
    let normalized: ReturnType<typeof normalizeTaskRequest<TInput>>;
    try {
      normalized = normalizeTaskRequest(
        request,
        this.dependencies.policy,
        modulePolicy,
      );
    } catch (error) {
      if (error instanceof TaskRequestValidationError) {
        return invalidTaskResult<TOutput>(
          request,
          error,
          this.dependencies.policy.version,
        );
      }
      throw error;
    }

    return this.tracer.trace(normalized.task, async (trace) => {
      const result = await this.executeNormalized(normalized, trace);
      trace.end(result);
      return result as AiTaskResult<TOutput>;
    });
  }

  private async executeNormalized<TInput>(
    normalized: ReturnType<typeof normalizeTaskRequest<TInput>>,
    trace: AiTaskTrace,
  ): Promise<AiTaskResult> {
    const modulePolicy = this.dependencies.modulePolicies.get(normalized.task.moduleId);
    const now = this.dependencies.now?.() ?? new Date();
    const candidates = await evaluateCandidates(
      normalized.task,
      this.dependencies.models.listEffective(now),
      {
        policy: this.dependencies.policy,
        modulePolicy,
        adapters: this.dependencies.adapters,
        performance: this.dependencies.repository,
        providerHealth: this.dependencies.providerHealth,
        concurrency: this.dependencies.concurrency,
        quotaAdvisor: this.dependencies.quotaAdvisor,
        economyOrder: normalized.task.qualityTier === "economy"
          ? await this.dependencies.economyOrder?.().catch(() => undefined)
          : undefined,
        now,
      },
    );
    let plan;
    try {
      plan = createExecutionPlan(normalized.task, candidates, normalized.retryPolicy);
    } catch (error) {
      if (!(error instanceof NoEligibleModelError)) throw error;
      trace.recordRouting({
        candidates,
        reasonCode: "NO_ELIGIBLE_MODEL",
        explanation: error.message,
      });
      const token = crypto.randomUUID();
      await this.dependencies.repository.startRun({
        task: normalized.task,
        policyVersion: this.dependencies.policy.version,
        candidates,
        feedbackTokenHash: await hashFeedbackToken(token),
      });
      const result: AiTaskResult = {
        taskId: normalized.task.taskId,
        moduleId: normalized.task.moduleId,
        status: "unresolved",
        attempts: [],
        validation: { passed: false, checks: [] },
        routing: {
          policyVersion: this.dependencies.policy.version,
          reasonCode: "NO_ELIGIBLE_MODEL",
          explanation:
            "No registered candidate satisfied every hard capability, data, budget, health, and adapter constraint.",
        },
        usage: { latencyMs: 0 },
        unresolvedReason: explainNoEligibleModel(candidates),
        failureCode: "NO_ELIGIBLE_MODEL",
        feedbackToken: token,
      };
      await this.dependencies.repository.completeRun(normalized.task.taskId, result);
      return result;
    }
    trace.recordRouting({
      candidates,
      plan,
      reasonCode: plan.routingReasonCode,
      explanation: plan.routingExplanation,
    });

    const feedbackToken = crypto.randomUUID();
    await this.dependencies.repository.startRun({
      task: normalized.task,
      policyVersion: this.dependencies.policy.version,
      candidates,
      plan,
      feedbackTokenHash: await hashFeedbackToken(feedbackToken),
    });
    console.info(
      JSON.stringify({
        component: "ai_reasoning_router",
        taskId: normalized.task.taskId,
        moduleId: normalized.task.moduleId,
        taskKind: normalized.task.taskKind,
        policyVersion: this.dependencies.policy.version,
        selectedProviderId: plan.selectedCandidate.providerId,
        selectedModelId: plan.selectedCandidate.modelId,
        routingReasonCode: plan.routingReasonCode,
      }),
    );
    try {
      const result = await this.controller.execute(
        normalized.task,
        plan,
        candidates,
        feedbackToken,
        trace,
      );
      await this.dependencies.repository.completeRun(normalized.task.taskId, result);
      return result;
    } catch {
      const result: AiTaskResult = {
        taskId: normalized.task.taskId,
        moduleId: normalized.task.moduleId,
        status: "failed",
        attempts: [],
        validation: { passed: false, checks: [] },
        routing: {
          policyVersion: this.dependencies.policy.version,
          reasonCode: plan.routingReasonCode,
          explanation: plan.routingExplanation,
        },
        usage: { latencyMs: 0 },
        unresolvedReason: "The task stopped before a safe result could be completed.",
        failureCode: "PROVIDER_UNAVAILABLE",
        feedbackToken,
      };
      await this.dependencies.repository.completeRun(normalized.task.taskId, result);
      return result;
    }
  }

  async submitFeedback(feedback: AiTaskFeedback) {
    validateFeedback(feedback);
    const feedbackTokenHash = await hashFeedbackToken(feedback.feedbackToken);
    const valid = await this.dependencies.repository.verifyFeedbackToken(
      feedback.taskId,
      feedback.moduleId,
      feedbackTokenHash,
    );
    if (!valid) throw new Error("Feedback token is invalid for this task and module");
    await this.dependencies.repository.saveFeedback(feedback);
    try {
      await this.tracer.recordFeedback?.(feedback);
    } catch {
      // Feedback is persisted; trace scoring is best-effort.
    }
  }

  explainRouting(taskId: string) {
    return this.dependencies.repository.explainRouting(taskId);
  }
}
