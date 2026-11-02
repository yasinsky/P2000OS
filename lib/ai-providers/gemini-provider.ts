import type {
  ModelInvocationRequest,
  ModelInvocationResult,
  ModelProviderAdapter,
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

type GeminiResponse = {
  id?: string;
  model?: string;
  choices?: Array<{ finish_reason?: string; message?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

export interface GeminiProviderOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: ProviderFetch;
}

/**
 * Google's free tier, through its OpenAI-compatible chat endpoint. Google may use free-tier
 * inputs to improve its products, so its model profile accepts public data only.
 */
export class GeminiProviderAdapter implements ModelProviderAdapter {
  readonly providerId = "google";
  private readonly baseUrl: string;
  private readonly fetcher: ProviderFetch;

  constructor(private readonly options: GeminiProviderOptions) {
    if (!options.apiKey.trim()) throw new Error("Gemini API key is required");
    this.baseUrl = (options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/+$/, "");
    this.fetcher = options.fetch ?? unboundFetch;
  }

  async invoke(request: ModelInvocationRequest): Promise<ModelInvocationResult> {
    const startedAt = Date.now();
    const modelId = request.model.modelId;
    const schemaPreflight = providerSchemaPreflight(request.outputSchema);
    if (!schemaPreflight.ok) {
      return failedInvocation({
        providerId: this.providerId,
        modelId,
        startedAt,
        errorCode: "PROVIDER_REQUEST_REJECTED",
        errorMessage: schemaPreflight.message,
      });
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), request.timeoutMs);
    const responseFormat =
      request.outputSchema && typeof request.outputSchema === "object"
        ? { type: "json_schema", json_schema: { name: "pmm_os_task_output", strict: true, schema: request.outputSchema } }
        : request.outputFormat === "text"
          ? undefined
          : { type: "json_object" };
    try {
      const response = await this.fetcher(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.options.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: modelId,
          messages: [
            ...(request.systemInstructions ? [{ role: "system", content: request.systemInstructions }] : []),
            { role: "user", content: buildTaskPrompt(request) },
          ],
          max_tokens: request.maxOutputTokens,
          response_format: responseFormat,
        }),
        signal: controller.signal,
      });
      const payload = (await readJsonSafely(response)) as GeminiResponse | undefined;
      if (!response.ok) {
        return failedInvocation({
          providerId: this.providerId,
          modelId,
          startedAt,
          errorCode: providerErrorCode(response.status),
          errorMessage: providerErrorMessage(payload, response.status),
        });
      }
      const choice = payload?.choices?.[0];
      const rawOutput = choice?.message?.content;
      if (typeof rawOutput !== "string" || !rawOutput) {
        return failedInvocation({
          providerId: this.providerId,
          modelId,
          startedAt,
          status: "invalid_response",
          errorCode: "PROVIDER_RESPONSE_INVALID",
          errorMessage: "Gemini returned no text",
          finishReason: choice?.finish_reason,
        });
      }
      if (choice?.finish_reason === "length") {
        return failedInvocation({
          providerId: this.providerId,
          modelId,
          startedAt,
          status: "invalid_response",
          errorCode: "PROVIDER_RESPONSE_INCOMPLETE",
          errorMessage: "Gemini stopped at the output limit",
          rawOutput,
          finishReason: choice.finish_reason,
          inputTokens: payload?.usage?.prompt_tokens,
          outputTokens: payload?.usage?.completion_tokens,
        });
      }
      return {
        providerId: this.providerId,
        modelId,
        rawOutput,
        parsedOutput: parseStructuredOutput(rawOutput, request.outputFormat),
        inputTokens: payload?.usage?.prompt_tokens,
        outputTokens: payload?.usage?.completion_tokens,
        latencyMs: Date.now() - startedAt,
        finishReason: choice?.finish_reason ?? "stop",
        providerRequestId: payload?.id,
        status: "success",
      };
    } catch (error) {
      const timedOut = isAbortError(error, controller.signal);
      return failedInvocation({
        providerId: this.providerId,
        modelId,
        startedAt,
        status: timedOut ? "timeout" : "provider_error",
        errorCode: timedOut ? "PROVIDER_TIMEOUT" : "PROVIDER_NETWORK_ERROR",
        errorMessage: timedOut ? `Gemini request exceeded ${request.timeoutMs}ms` : "Gemini request failed",
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}
