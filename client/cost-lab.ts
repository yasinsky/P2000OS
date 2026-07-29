export type TrackUsageInput = {
  externalEventId?: string;
  timestamp?: string;
  project: string;
  module: string;
  workflow: string;
  task: string;
  provider: string;
  model: string;
  usage: Record<string, number | undefined>;
  status: "success" | "failed" | "partial";
  latencyMs?: number;
  traceId?: string;
  requestId?: string;
  retryCount?: number;
  metadata?: Record<string, string | number | boolean | null>;
};

export function createCostLabClient(options: { endpoint: string; apiKey: string; timeoutMs?: number; retries?: number }) {
  return {
    async trackUsage(input: TrackUsageInput): Promise<{ ok: boolean; eventId?: string; error?: string }> {
      const payload = {
        external_event_id: input.externalEventId ?? crypto.randomUUID(),
        timestamp: input.timestamp ?? new Date().toISOString(),
        project: input.project,
        module: input.module,
        workflow: input.workflow,
        task: input.task,
        provider: input.provider,
        model: input.model,
        environment: process.env.NODE_ENV === "production" ? "production" : "development",
        usage: input.usage,
        latency_ms: input.latencyMs ?? 0,
        retry_count: input.retryCount ?? 0,
        status: input.status,
        request_id: input.requestId,
        trace_id: input.traceId,
        metadata: input.metadata ?? {},
      };

      const retries = options.retries ?? 1;
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
          const response = await fetch(`${options.endpoint}/api/v1/usage-events`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-api-key": options.apiKey },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(options.timeoutMs ?? 2_000),
          });
          if (!response.ok) throw new Error(`AI Cost Lab returned ${response.status}`);
          const result = (await response.json()) as { event_id: string };
          return { ok: true, eventId: result.event_id };
        } catch (error) {
          if (attempt === retries) {
            console.warn("AI Cost Lab tracking failed", { workflow: input.workflow, provider: input.provider, model: input.model, error: error instanceof Error ? error.message : "Unknown error" });
            return { ok: false, error: error instanceof Error ? error.message : "Unknown tracking error" };
          }
        }
      }
      return { ok: false, error: "Tracking failed" };
    },
  };
}
