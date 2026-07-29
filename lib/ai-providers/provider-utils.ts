import type {
  ModelInvocationRequest,
  ModelInvocationResult,
} from "./adapter";

export type ProviderFetch = typeof fetch;

export function buildTaskPrompt(request: ModelInvocationRequest) {
  let input: string;
  if (typeof request.input === "string") {
    input = request.input;
  } else {
    try {
      input = JSON.stringify(request.input);
    } catch {
      input = String(request.input);
    }
  }
  const formatInstruction =
    request.outputFormat === "text"
      ? ""
      : "\n\nReturn only valid JSON without Markdown fences.";
  return `${request.taskInstructions}${formatInstruction}\n\nTask input:\n${input}`;
}

export function parseStructuredOutput(rawOutput: string, outputFormat: string) {
  if (outputFormat === "text") return undefined;
  try {
    return JSON.parse(rawOutput) as unknown;
  } catch {
    return undefined;
  }
}

export function providerErrorMessage(payload: unknown, status: number) {
  if (payload && typeof payload === "object") {
    const error = (payload as { error?: unknown }).error;
    if (error && typeof error === "object") {
      const message = (error as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) {
        return message.slice(0, 500);
      }
    }
  }
  return `Provider returned HTTP ${status}`;
}

export function providerErrorCode(status: number) {
  if (status === 401 || status === 403) return "PROVIDER_AUTH_ERROR";
  if (status === 429) return "PROVIDER_RATE_LIMIT";
  if (status >= 500) return "PROVIDER_UNAVAILABLE";
  return "PROVIDER_REQUEST_REJECTED";
}

export function failedInvocation(input: {
  providerId: string;
  modelId: string;
  startedAt: number;
  status?: ModelInvocationResult["status"];
  errorCode: string;
  errorMessage: string;
  providerRequestId?: string;
  rawOutput?: unknown;
  finishReason?: string;
}): ModelInvocationResult {
  return {
    providerId: input.providerId,
    modelId: input.modelId,
    rawOutput: input.rawOutput,
    latencyMs: Date.now() - input.startedAt,
    status: input.status ?? "provider_error",
    errorCode: input.errorCode,
    errorMessage: input.errorMessage,
    providerRequestId: input.providerRequestId,
    finishReason: input.finishReason,
  };
}

export async function readJsonSafely(response: Response) {
  try {
    return (await response.json()) as unknown;
  } catch {
    return undefined;
  }
}

export function isAbortError(error: unknown, signal: AbortSignal) {
  return (
    signal.aborted ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}
