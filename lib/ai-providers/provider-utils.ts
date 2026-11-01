import type {
  ModelInvocationRequest,
  ModelInvocationResult,
} from "./adapter";

/** The native fetch must not be called as a method: on Workers that throws outside a page request. */
export const unboundFetch: typeof fetch = (input, init) => fetch(input, init);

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
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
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
    inputTokens: input.inputTokens,
    cachedInputTokens: input.cachedInputTokens,
    outputTokens: input.outputTokens,
    reasoningTokens: input.reasoningTokens,
  };
}

export function providerSchemaPreflight(schema: unknown) {
  if (schema == null) return { ok: true as const };
  let serialized = "";
  try {
    const encoded = JSON.stringify(schema);
    if (typeof encoded !== "string") {
      return { ok: false as const, message: "The output schema is not JSON-serializable." };
    }
    serialized = encoded;
  } catch {
    return { ok: false as const, message: "The output schema is not JSON-serializable." };
  }
  let enumValues = 0;
  let totalStringChars = 0;
  let largestEnumChars = 0;
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      totalStringChars += value.length;
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "enum" && Array.isArray(child)) {
        enumValues += child.length;
        if (child.length > 250) {
          largestEnumChars = Math.max(
            largestEnumChars,
            child.reduce(
              (sum, item) => sum + (typeof item === "string" ? item.length : 0),
              0,
            ),
          );
        }
      }
      visit(child);
    }
  };
  visit(schema);
  const reason =
    serialized.length > 48_000
      ? `serialized schema size ${serialized.length} exceeds the portable 48000-character guardrail`
      : enumValues > 1_000
        ? `schema enum count ${enumValues} exceeds the provider limit of 1000`
        : totalStringChars > 120_000
          ? `schema string content ${totalStringChars} exceeds the provider limit of 120000 characters`
          : largestEnumChars > 15_000
            ? `a large enum contains ${largestEnumChars} string characters, above the provider limit of 15000`
            : null;
  return reason
    ? { ok: false as const, message: `Output schema rejected before provider invocation: ${reason}.` }
    : { ok: true as const };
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
