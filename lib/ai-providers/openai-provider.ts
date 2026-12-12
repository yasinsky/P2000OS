import type {
  ModelInvocationRequest,
  ModelInvocationResult,
  ModelProviderAdapter,
  ProviderHealthResult,
} from "./adapter";
import {
  buildTaskPrompt,
  failedInvocation,
  isAbortError,
  parseStructuredOutput,
  providerErrorCode,
  providerErrorMessage,
  providerSchemaPreflight,
  readJsonSafely,
  type ProviderFetch,
  unboundFetch,
} from "./provider-utils";

type OpenAiResponse = {
  id?: string;
  model?: string;
  status?: string;
  output_text?: string;
  output?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string; refusal?: string }>;
  }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
    output_tokens_details?: { reasoning_tokens?: number };
  };
  incomplete_details?: { reason?: string };
  error?: { code?: string; message?: string };
};

type OpenAiEmbeddingResponse = {
  model?: string;
  data?: Array<{ index?: number; embedding?: number[] }>;
  usage?: { prompt_tokens?: number; total_tokens?: number };
  error?: { code?: string; message?: string };
};

export interface OpenAiProviderOptions {
  apiKey: string;
  baseUrl?: string;
  organization?: string;
  project?: string;
  healthCheckModel?: string;
  fetch?: ProviderFetch;
}

function textFromResponse(payload: OpenAiResponse) {
  if (typeof payload.output_text === "string") return payload.output_text;
  return (payload.output ?? [])
    .flatMap((item) => item.content ?? [])
    .filter((item) => item.type === "output_text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("");
}

function refusalFromResponse(payload: OpenAiResponse) {
  return (payload.output ?? [])
    .flatMap((item) => item.content ?? [])
    .find((item) => item.type === "refusal" || typeof item.refusal === "string")
    ?.refusal;
}

export class OpenAiProviderAdapter implements ModelProviderAdapter {
  readonly providerId = "openai";
  private readonly baseUrl: string;
  private readonly fetcher: ProviderFetch;

  constructor(private readonly options: OpenAiProviderOptions) {
    if (!options.apiKey.trim()) throw new Error("OpenAI API key is required");
    this.baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    this.fetcher = options.fetch ?? unboundFetch;
  }

  private headers(idempotencyKey?: string) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.apiKey}`,
      "Content-Type": "application/json",
    };
    if (this.options.organization) {
      headers["OpenAI-Organization"] = this.options.organization;
    }
    if (this.options.project) headers["OpenAI-Project"] = this.options.project;
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    return headers;
  }

  async invoke(request: ModelInvocationRequest): Promise<ModelInvocationResult> {
    if (request.model.capabilities.embeddings) return this.invokeEmbeddings(request);
    const startedAt = Date.now();
    const schemaPreflight = providerSchemaPreflight(request.outputSchema);
    if (!schemaPreflight.ok) {
      return failedInvocation({
        providerId: this.providerId,
        modelId: request.model.modelId,
        startedAt,
        errorCode: "PROVIDER_REQUEST_REJECTED",
        errorMessage: schemaPreflight.message,
      });
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), request.timeoutMs);
    const textFormat =
      request.outputSchema && typeof request.outputSchema === "object"
        ? {
            format: {
              type: "json_schema",
              name: "pmm_os_task_output",
              strict: true,
              schema: request.outputSchema,
            },
          }
        : request.outputFormat === "text"
          ? undefined
          : { format: { type: "json_object" } };
    const body: Record<string, unknown> = {
      model: request.model.modelId,
      instructions: request.systemInstructions,
      input: [{ role: "user", content: buildTaskPrompt(request) }],
      max_output_tokens: request.maxOutputTokens,
      store: false,
      text: textFormat,
    };
    if (request.temperature != null) body.temperature = request.temperature;
    if (request.reasoningEffort) {
      body.reasoning = { effort: request.reasoningEffort };
    }
    try {
      const response = await this.fetcher(`${this.baseUrl}/responses`, {
        method: "POST",
        headers: this.headers(request.idempotencyKey),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload = (await readJsonSafely(response)) as OpenAiResponse | undefined;
      const requestId = response.headers.get("x-request-id") ?? payload?.id;
      if (!response.ok) {
        return failedInvocation({
          providerId: this.providerId,
          modelId: request.model.modelId,
          startedAt,
          errorCode: providerErrorCode(response.status),
          errorMessage: providerErrorMessage(payload, response.status),
          providerRequestId: requestId,
        });
      }
      if (!payload) {
        return failedInvocation({
          providerId: this.providerId,
          modelId: request.model.modelId,
          startedAt,
          status: "invalid_response",
          errorCode: "PROVIDER_RESPONSE_INVALID",
          errorMessage: "OpenAI returned a non-JSON response",
          providerRequestId: requestId,
        });
      }
      const rawOutput = textFromResponse(payload);
      const refusal = refusalFromResponse(payload);
      if (refusal) {
        return failedInvocation({
          providerId: this.providerId,
          modelId: payload.model ?? request.model.modelId,
          startedAt,
          status: "invalid_response",
          errorCode: "PROVIDER_REFUSAL",
          errorMessage: "OpenAI refused the request",
          providerRequestId: requestId,
          rawOutput,
          finishReason: payload.status,
        });
      }
      if (payload.status && payload.status !== "completed") {
        const totalInputTokens = payload.usage?.input_tokens;
        const cachedInputTokens = payload.usage?.input_tokens_details?.cached_tokens ?? 0;
        return failedInvocation({
          providerId: this.providerId,
          modelId: payload.model ?? request.model.modelId,
          startedAt,
          status: "invalid_response",
          errorCode:
            payload.status === "incomplete"
              ? "PROVIDER_RESPONSE_INCOMPLETE"
              : "PROVIDER_REQUEST_REJECTED",
          errorMessage:
            payload.error?.message ??
            payload.incomplete_details?.reason ??
            `OpenAI response status was ${payload.status}`,
          providerRequestId: requestId,
          rawOutput,
          finishReason: payload.status,
          inputTokens: totalInputTokens == null
            ? undefined
            : Math.max(0, totalInputTokens - cachedInputTokens),
          cachedInputTokens,
          outputTokens: payload.usage?.output_tokens,
          reasoningTokens: payload.usage?.output_tokens_details?.reasoning_tokens,
        });
      }
      const totalInputTokens = payload.usage?.input_tokens;
      const cachedInputTokens = payload.usage?.input_tokens_details?.cached_tokens ?? 0;
      return {
        providerId: this.providerId,
        modelId: payload.model ?? request.model.modelId,
        rawOutput,
        parsedOutput: parseStructuredOutput(rawOutput, request.outputFormat),
        inputTokens: totalInputTokens == null ? undefined : Math.max(0, totalInputTokens - cachedInputTokens),
        cachedInputTokens,
        outputTokens: payload.usage?.output_tokens,
        reasoningTokens: payload.usage?.output_tokens_details?.reasoning_tokens,
        latencyMs: Date.now() - startedAt,
        finishReason: payload.status ?? "completed",
        providerRequestId: requestId,
        status: "success",
      };
    } catch (error) {
      const timedOut = isAbortError(error, controller.signal);
      return failedInvocation({
        providerId: this.providerId,
        modelId: request.model.modelId,
        startedAt,
        status: timedOut ? "timeout" : "provider_error",
        errorCode: timedOut ? "PROVIDER_TIMEOUT" : "PROVIDER_NETWORK_ERROR",
        errorMessage: timedOut
          ? `OpenAI request exceeded ${request.timeoutMs}ms`
          : error instanceof Error
            ? error.message
            : "OpenAI request failed",
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  private async invokeEmbeddings(request: ModelInvocationRequest): Promise<ModelInvocationResult> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), request.timeoutMs);
    const candidate = request.input as { inputs?: unknown };
    const inputs = Array.isArray(candidate?.inputs) ? candidate.inputs : request.input;
    try {
      const response = await this.fetcher(`${this.baseUrl}/embeddings`, {
        method: "POST",
        headers: this.headers(request.idempotencyKey),
        body: JSON.stringify({ model: request.model.modelId, input: inputs, dimensions: 1536, encoding_format: "float" }),
        signal: controller.signal,
      });
      const payload = (await readJsonSafely(response)) as OpenAiEmbeddingResponse | undefined;
      const requestId = response.headers.get("x-request-id") ?? undefined;
      if (!response.ok || !payload) {
        return failedInvocation({
          providerId: this.providerId,
          modelId: request.model.modelId,
          startedAt,
          errorCode: providerErrorCode(response.status),
          errorMessage: providerErrorMessage(payload, response.status),
          providerRequestId: requestId,
        });
      }
      const vectors = (payload.data ?? [])
        .sort((left, right) => (left.index ?? 0) - (right.index ?? 0))
        .map((item) => item.embedding)
        .filter((item): item is number[] => Array.isArray(item));
      if (!vectors.length || vectors.some((vector) => vector.length !== 1536 || vector.some((value) => !Number.isFinite(value)))) {
        return failedInvocation({
          providerId: this.providerId,
          modelId: payload.model ?? request.model.modelId,
          startedAt,
          status: "invalid_response",
          errorCode: "PROVIDER_RESPONSE_INVALID",
          errorMessage: "OpenAI returned invalid embedding vectors",
          providerRequestId: requestId,
        });
      }
      return {
        providerId: this.providerId,
        modelId: payload.model ?? request.model.modelId,
        rawOutput: vectors,
        parsedOutput: vectors,
        inputTokens: payload.usage?.prompt_tokens ?? payload.usage?.total_tokens,
        outputTokens: 0,
        latencyMs: Date.now() - startedAt,
        finishReason: "completed",
        providerRequestId: requestId,
        status: "success",
      };
    } catch (error) {
      const timedOut = isAbortError(error, controller.signal);
      return failedInvocation({
        providerId: this.providerId,
        modelId: request.model.modelId,
        startedAt,
        status: timedOut ? "timeout" : "provider_error",
        errorCode: timedOut ? "PROVIDER_TIMEOUT" : "PROVIDER_NETWORK_ERROR",
        errorMessage: timedOut ? `OpenAI request exceeded ${request.timeoutMs}ms` : error instanceof Error ? error.message : "OpenAI embedding request failed",
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    try {
      const model = encodeURIComponent(this.options.healthCheckModel ?? "gpt-6.1-terra");
      const response = await this.fetcher(`${this.baseUrl}/models/${model}`, {
        headers: this.headers(),
        signal: controller.signal,
      });
      return {
        status: response.ok
          ? "healthy"
          : response.status === 429 || response.status >= 500
            ? "degraded"
            : "unavailable",
        latencyMs: Date.now() - startedAt,
        checkedAt: new Date().toISOString(),
      };
    } catch {
      return {
        status: "unavailable",
        latencyMs: Date.now() - startedAt,
        checkedAt: new Date().toISOString(),
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
