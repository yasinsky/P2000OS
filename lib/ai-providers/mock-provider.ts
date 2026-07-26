import type {
  ModelInvocationRequest,
  ModelInvocationResult,
  ModelProviderAdapter,
  ProviderHealthResult,
} from "./adapter";

export type MockResponse =
  | Partial<ModelInvocationResult>
  | ((request: ModelInvocationRequest, invocationNumber: number) => Partial<ModelInvocationResult>);

export class DeterministicMockProvider implements ModelProviderAdapter {
  readonly invocations: ModelInvocationRequest[] = [];
  private cursor = 0;

  constructor(
    public readonly providerId: string,
    private readonly responses: MockResponse[] = [],
  ) {}

  async invoke(request: ModelInvocationRequest): Promise<ModelInvocationResult> {
    this.invocations.push(request);
    const configured = this.responses[Math.min(this.cursor, this.responses.length - 1)];
    this.cursor += 1;
    const override =
      typeof configured === "function" ? configured(request, this.cursor) : configured ?? {};
    const rawOutput =
      override.rawOutput ??
      (request.outputFormat === "text"
        ? `Mock result for ${request.taskInstructions}`
        : { ok: true, model: request.model.modelId });

    return {
      providerId: this.providerId,
      modelId: request.model.modelId,
      rawOutput,
      parsedOutput:
        override.parsedOutput ??
        (typeof rawOutput === "string" && request.outputFormat !== "text"
          ? undefined
          : rawOutput),
      inputTokens: override.inputTokens ?? 100,
      cachedInputTokens: override.cachedInputTokens ?? 0,
      outputTokens: override.outputTokens ?? 25,
      providerReportedCostUsd: override.providerReportedCostUsd,
      latencyMs: override.latencyMs ?? 20,
      finishReason: override.finishReason ?? "stop",
      providerRequestId: override.providerRequestId ?? `mock-${this.cursor}`,
      status: override.status ?? "success",
      errorCode: override.errorCode,
      errorMessage: override.errorMessage,
    };
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    return { status: "healthy", checkedAt: new Date().toISOString(), latencyMs: 1 };
  }
}
