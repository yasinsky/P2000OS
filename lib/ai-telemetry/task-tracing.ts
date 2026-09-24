import type { ModelInvocationRequest, ModelInvocationResult } from "../ai-providers/adapter";
import type {
  AiTaskFeedback,
  AiTaskResult,
  AttemptType,
  CandidateScore,
  ExecutionPlan,
  FailureType,
  NormalizedAiTaskRequest,
  ValidationCheckResult,
} from "../ai-routing/contracts";

/**
 * Observability hooks for one routed AI task. The router opens a task trace,
 * records model selection, one observation per provider attempt, and the final
 * result. Implementations must never throw into the routing path.
 */
export interface AiTaskTrace {
  recordRouting(input: {
    candidates: CandidateScore[];
    plan?: ExecutionPlan;
    reasonCode: string;
    explanation: string;
  }): void;
  startAttempt(input: {
    attemptNumber: number;
    attemptType: AttemptType;
    retryReason?: string;
    request: ModelInvocationRequest;
  }): AiAttemptTrace;
  end(result: AiTaskResult): void;
}

export interface AiAttemptTrace {
  end(input: {
    invocation: ModelInvocationResult;
    estimatedCostUsd?: number;
    validation: {
      passed: boolean;
      failureType?: FailureType;
      responseCategory?: string;
      validationCategory?: string;
      checks: ValidationCheckResult[];
    };
  }): void;
}

export interface AiTaskTracer {
  trace<T>(
    task: NormalizedAiTaskRequest,
    run: (trace: AiTaskTrace) => Promise<T>,
  ): Promise<T>;
  recordFeedback?(feedback: AiTaskFeedback): Promise<void>;
}

const noopAttempt: AiAttemptTrace = { end() {} };
const noopTrace: AiTaskTrace = {
  recordRouting() {},
  startAttempt: () => noopAttempt,
  end() {},
};

export class NoopAiTaskTracer implements AiTaskTracer {
  trace<T>(_task: NormalizedAiTaskRequest, run: (trace: AiTaskTrace) => Promise<T>) {
    return run(noopTrace);
  }
}

export const noopAiTaskTrace = noopTrace;
