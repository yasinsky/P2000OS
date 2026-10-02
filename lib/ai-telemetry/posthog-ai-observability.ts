import { PostHog } from "posthog-node";
import type {
  ModelInvocationRequest,
  ModelInvocationResult,
} from "../ai-providers/adapter";
import { buildTaskPrompt } from "../ai-providers/provider-utils";

const posthogApiKey = process.env.POSTHOG_API_KEY;
const posthogHost = process.env.POSTHOG_HOST;

if (process.env.NODE_ENV === "development" && !posthogApiKey) {
  throw new Error(
    "POSTHOG_API_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_API_KEY is configured",
  );
}

if (process.env.NODE_ENV === "development" && !posthogHost) {
  throw new Error(
    "POSTHOG_HOST variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_HOST is configured",
  );
}

const posthog = posthogApiKey && posthogHost
  ? new PostHog(posthogApiKey, { host: posthogHost, privacyMode: false, flushAt: 1 })
  : undefined;

function aiContent(value: unknown) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function aiEventProperties(
  request: ModelInvocationRequest,
  result: ModelInvocationResult,
) {
  const context = request.aiObservability!;
  return {
    $ai_trace_id: context.traceId,
    $ai_session_id: context.sessionId,
    $ai_model: result.modelId,
    $ai_provider: result.providerId,
    $ai_input_tokens: result.inputTokens,
    $ai_cache_read_input_tokens: result.cachedInputTokens,
    $ai_output_tokens: result.outputTokens,
    $ai_latency: result.latencyMs / 1_000,
    $ai_stop_reason: result.finishReason,
    $ai_temperature: request.temperature,
    $ai_max_tokens: request.maxOutputTokens,
    $ai_is_error: result.status !== "success" ? true : undefined,
    $ai_error: result.status !== "success" ? result.errorMessage : undefined,
  };
}

export function captureAiInvocation(
  request: ModelInvocationRequest,
  result: ModelInvocationResult,
) {
  if (!posthog || !request.aiObservability) return;

  const properties = aiEventProperties(request, result);
  const distinctId = request.aiObservability.sessionId;

  if (request.model.capabilities.embeddings) {
    const input = request.input as { inputs?: unknown };
    posthog.capture({
      distinctId,
      event: "$ai_embedding",
      properties: {
        ...properties,
        $ai_input: Array.isArray(input?.inputs) ? input.inputs : request.input,
      },
    });
    return;
  }

  const input = [
    ...(request.systemInstructions
      ? [{ role: "system", content: request.systemInstructions }]
      : []),
    { role: "user", content: buildTaskPrompt(request) },
  ];
  posthog.capture({
    distinctId,
    event: "$ai_generation",
    properties: {
      ...properties,
      $ai_input: input,
      $ai_output_choices:
        result.rawOutput === undefined
          ? undefined
          : [{ role: "assistant", content: aiContent(result.rawOutput) }],
    },
  });
}
