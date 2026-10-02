import type { ModelProfile, OutputFormat } from "../ai-routing/contracts";

export interface ModelInvocationRequest {
  model: ModelProfile;
  systemInstructions?: string;
  taskInstructions: string;
  input: unknown;
  outputSchema?: unknown;
  outputFormat: OutputFormat;
  maxOutputTokens?: number;
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
  temperature?: number;
  timeoutMs: number;
  idempotencyKey: string;
  aiObservability?: {
    sessionId: string;
    traceId: string;
  };
}

export interface ModelInvocationResult {
  providerId: string;
  modelId: string;
  rawOutput: unknown;
  parsedOutput?: unknown;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  providerReportedCostUsd?: number;
  latencyMs: number;
  finishReason?: string;
  providerRequestId?: string;
  status: "success" | "timeout" | "provider_error" | "invalid_response";
  errorCode?: string;
  errorMessage?: string;
}

export interface ProviderHealthResult {
  status: "healthy" | "degraded" | "unavailable";
  latencyMs?: number;
  checkedAt: string;
}

export interface ModelProviderAdapter {
  providerId: string;
  invoke(request: ModelInvocationRequest): Promise<ModelInvocationResult>;
  healthCheck?(): Promise<ProviderHealthResult>;
}
