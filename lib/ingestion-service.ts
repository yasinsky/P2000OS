import { calculateCost } from "./cost-calculation";
import type { RateDefinition } from "./types";
import type { UsageEventPayload } from "./usage-schema";

export type StoredIngestionResult = { id: string; calculationStatus: "estimated" | "unresolved" };

export type TrustedIngestionOptions = {
  trustedEstimatedCostUsdMicros?: number | null;
};

export interface UsageRepository {
  findDuplicate(externalEventId: string): Promise<StoredIngestionResult | null>;
  findRate(provider: string, model: string, timestamp: string): Promise<RateDefinition | null>;
  findExchangeRate(timestamp: string): Promise<number | null>;
  storeEvent(payload: UsageEventPayload, calculation: ReturnType<typeof calculateCost>, rate: RateDefinition | null, options?: TrustedIngestionOptions): Promise<StoredIngestionResult>;
  createIssue(input: { type: string; title: string; description: string; project: string; provider: string; model?: string; workflow: string; eventId: string; suggestedAction: string; source?: string }): Promise<void>;
}

export async function ingestUsageEvent(
  payload: UsageEventPayload,
  repository: UsageRepository,
  options?: TrustedIngestionOptions,
) {
  const duplicate = await repository.findDuplicate(payload.external_event_id);
  if (duplicate) {
    return { ...duplicate, duplicate: true };
  }

  const [rate, fx] = await Promise.all([
    repository.findRate(payload.provider, payload.model, payload.timestamp),
    repository.findExchangeRate(payload.timestamp),
  ]);

  const calculation = calculateCost(
    {
      inputTokens: payload.usage.input_tokens,
      cachedInputTokens: payload.usage.cached_input_tokens,
      outputTokens: payload.usage.output_tokens,
      reasoningTokens: payload.usage.reasoning_tokens,
      toolCalls: payload.usage.tool_calls,
      pageCount: payload.usage.page_count,
      searchCount: payload.usage.search_count,
      creditCount: payload.usage.credit_count,
      browserMinutes: payload.usage.browser_minutes,
    },
    rate,
    fx,
  );

  const stored = await repository.storeEvent(payload, calculation, rate, options);
  if (!rate) {
    await repository.createIssue({
      type: "missing rate",
      title: `No rate found for ${payload.model}`,
      description: "The usage event was saved, but its cost remains unresolved.",
      project: payload.project,
      provider: payload.provider,
      model: payload.model,
      workflow: payload.workflow,
      eventId: stored.id,
      suggestedAction: "Create or verify a rate version effective on or before the event timestamp.",
    });
  }

  return { ...stored, duplicate: false, calculation };
}
