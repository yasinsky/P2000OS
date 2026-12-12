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

type AnthropicResponse = {
  id?: string;
  model?: string;
  type?: string;
  content?: Array<{ type?: string; text?: string }>;
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
    output_tokens?: number;
  };
  error?: { type?: string; message?: string };
};

export interface AnthropicProviderOptions {
  apiKey: string;
  baseUrl?: string;
  apiVersion?: string;
  healthCheckModel?: string;
  fetch?: ProviderFetch;
}

const unsupportedStructuredOutputConstraints = new Map<string, string>([
  ["minItems", "minimum array items"],
  ["maxItems", "maximum array items"],
  ["minLength", "minimum string length"],
  ["maxLength", "maximum string length"],
  ["minimum", "minimum value"],
  ["maximum", "maximum value"],
]);

export function prepareAnthropicOutputSchema(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(prepareAnthropicOutputSchema);
  }
  if (!value || typeof value !== "object") return value;

  const input = value as Record<string, unknown>;
  // Anthropic rejects an enum under a `type` list that includes "null" ("Enum value ... does not
  // match declared type"). Spell the nullable enum as a union, which it accepts.
  if (Array.isArray(input.type) && input.type.includes("null") && Array.isArray(input.enum)) {
    const { type, enum: values, ...rest } = input;
    const concrete = (type as unknown[]).filter((item) => item !== "null");
    return {
      anyOf: [
        prepareAnthropicOutputSchema({
          ...rest,
          type: concrete.length === 1 ? concrete[0] : concrete,
          enum: (values as unknown[]).filter((item) => item !== null),
        }),
        { type: "null" },
      ],
    };
  }
  const output: Record<string, unknown> = {};
  const enforcedAfterGeneration: string[] = [];
  for (const [key, item] of Object.entries(input)) {
    const label = unsupportedStructuredOutputConstraints.get(key);
    if (label) {
      enforcedAfterGeneration.push(`${label}: ${String(item)}`);
      continue;
    }
    output[key] = prepareAnthropicOutputSchema(item);
  }
  if (enforcedAfterGeneration.length) {
    const existing =
      typeof output.description === "string" && output.description.trim()
        ? `${output.description.trim()} `
        : "";
    output.description =
      `${existing}Application-enforced constraints: ${enforcedAfterGeneration.join("; ")}.`;
  }
  return output;
}

export class AnthropicProviderAdapter implements ModelProviderAdapter {
  readonly providerId = "anthropic";
  private readonly baseUrl: string;
  private readonly fetcher: ProviderFetch;

  constructor(private readonly options: AnthropicProviderOptions) {
    if (!options.apiKey.trim()) throw new Error("Anthropic API key is required");
    this.baseUrl = (options.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");
    this.fetcher = options.fetch ?? unboundFetch;
  }

  private headers() {
    return {
      "x-api-key": this.options.apiKey,
      "anthropic-version": this.options.apiVersion ?? "2023-06-01",
      "Content-Type": "application/json",
    };
  }

  async invoke(request: ModelInvocationRequest): Promise<ModelInvocationResult> {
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
    const body: Record<string, unknown> = {
      model: request.model.modelId,
      max_tokens: Math.max(1, Math.floor(request.maxOutputTokens ?? 4_096)),
      system: request.systemInstructions,
      messages: [{ role: "user", content: buildTaskPrompt(request) }],
    };
    if (request.temperature != null) body.temperature = request.temperature;
    // Claude 5 models think before answering and the thinking counts against max_tokens; their default
    // effort is high, which can use up the budget of a bounded extraction before the JSON is written.
    const outputConfig: Record<string, unknown> = /^claude-(?:sonnet|opus)-5/.test(request.model.modelId)
      ? { effort: request.reasoningEffort === "high" ? "high" : request.reasoningEffort === "medium" ? "medium" : "low" }
      : {};
    if (request.outputSchema && typeof request.outputSchema === "object") {
      outputConfig.format = { type: "json_schema", schema: prepareAnthropicOutputSchema(request.outputSchema) };
    }
    if (Object.keys(outputConfig).length) body.output_config = outputConfig;
    try {
      const response = await this.fetcher(`${this.baseUrl}/messages`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload = (await readJsonSafely(response)) as AnthropicResponse | undefined;
      const requestId = response.headers.get("request-id") ?? payload?.id;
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
          errorMessage: "Anthropic returned a non-JSON response",
          providerRequestId: requestId,
        });
      }
      if (payload.type === "error" || payload.error) {
        return failedInvocation({
          providerId: this.providerId,
          modelId: payload.model ?? request.model.modelId,
          startedAt,
          status: "invalid_response",
          errorCode: "PROVIDER_REQUEST_REJECTED",
          errorMessage: payload.error?.message ?? "Anthropic rejected the request",
          providerRequestId: requestId,
        });
      }
      if (payload.stop_reason === "refusal" || payload.stop_reason === "max_tokens") {
        const rawOutput = (payload.content ?? [])
          .filter((block) => block.type === "text" && typeof block.text === "string")
          .map((block) => block.text)
          .join("");
        return failedInvocation({
          providerId: this.providerId,
          modelId: payload.model ?? request.model.modelId,
          startedAt,
          status: "invalid_response",
          errorCode:
            payload.stop_reason === "refusal"
              ? "PROVIDER_REFUSAL"
              : "PROVIDER_RESPONSE_INCOMPLETE",
          errorMessage:
            payload.stop_reason === "refusal"
              ? "Anthropic refused the request"
              : "Anthropic reached the output-token limit",
          providerRequestId: requestId,
          rawOutput,
          finishReason: payload.stop_reason,
        });
      }
      const rawOutput = (payload.content ?? [])
        .filter((block) => block.type === "text" && typeof block.text === "string")
        .map((block) => block.text)
        .join("");
      const uncachedInput = payload.usage?.input_tokens ?? 0;
      const cacheCreation = payload.usage?.cache_creation_input_tokens ?? 0;
      const cacheRead = payload.usage?.cache_read_input_tokens ?? 0;
      return {
        providerId: this.providerId,
        modelId: payload.model ?? request.model.modelId,
        rawOutput,
        parsedOutput: parseStructuredOutput(rawOutput, request.outputFormat),
        inputTokens: uncachedInput + cacheCreation,
        cachedInputTokens: cacheRead,
        outputTokens: payload.usage?.output_tokens,
        latencyMs: Date.now() - startedAt,
        finishReason: payload.stop_reason,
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
          ? `Anthropic request exceeded ${request.timeoutMs}ms`
          : error instanceof Error
            ? error.message
            : "Anthropic request failed",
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
      const model = encodeURIComponent(
        this.options.healthCheckModel ?? "claude-sonnet-5-5",
      );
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
