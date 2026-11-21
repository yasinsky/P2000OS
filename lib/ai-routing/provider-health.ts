import type { ModelInvocationResult } from "../ai-providers/adapter";
import type { ProviderHealth } from "./contracts";

type Observation = {
  status: ModelInvocationResult["status"];
  rateLimited: boolean;
  latencyMs: number;
  at: string;
};

/** How long a provider that just rate limited is deprioritised. */
export const RATE_LIMIT_COOLDOWN_MS = 90_000;

export class ProviderHealthMonitor {
  readonly values = new Map<string, ProviderHealth>();
  private readonly observations = new Map<string, Observation[]>();
  private readonly cooldowns = new Map<string, number>();

  constructor(private readonly windowSize = 50) {}

  record(result: ModelInvocationResult, at = new Date()) {
    const providerObservations = this.observations.get(result.providerId) ?? [];
    providerObservations.push({
      status: result.status,
      rateLimited: result.errorCode?.toLowerCase().includes("rate") ?? false,
      latencyMs: result.latencyMs,
      at: at.toISOString(),
    });
    if (result.status !== "success" && result.errorCode?.toLowerCase().includes("rate")) {
      this.cooldowns.set(result.providerId, at.getTime() + RATE_LIMIT_COOLDOWN_MS);
    } else if (result.status === "success") {
      this.cooldowns.delete(result.providerId);
    }
    if (providerObservations.length > this.windowSize) providerObservations.shift();
    this.observations.set(result.providerId, providerObservations);

    const count = providerObservations.length;
    const timeouts = providerObservations.filter((item) => item.status === "timeout").length;
    const errors = providerObservations.filter(
      (item) => item.status === "provider_error" || item.status === "invalid_response",
    ).length;
    const rateLimits = providerObservations.filter((item) => item.rateLimited).length;
    const score = Math.max(
      0,
      Math.min(1, 1 - (timeouts / count) * 0.5 - (errors / count) * 0.45 - (rateLimits / count) * 0.2),
    );
    const lastFive = providerObservations.slice(-5);
    const unavailable =
      lastFive.length === 5 && lastFive.every((item) => item.status !== "success");
    this.values.set(result.providerId, {
      providerId: result.providerId,
      status: unavailable ? "unavailable" : score < 0.6 ? "degraded" : "healthy",
      score,
      recentTimeoutRate: timeouts / count,
      recentErrorRate: errors / count,
      recentRateLimitRate: rateLimits / count,
      averageLatencyMs:
        providerObservations.reduce((sum, item) => sum + item.latencyMs, 0) / count,
      lastSuccessfulRequestAt: providerObservations
        .filter((item) => item.status === "success")
        .at(-1)?.at,
      rateLimitedUntil: this.cooldowns.has(result.providerId)
        ? new Date(this.cooldowns.get(result.providerId)!).toISOString()
        : undefined,
      checkedAt: at.toISOString(),
    });
  }
}
