import { usageEvents } from "../lib/seed-data";

const endpoint = process.env.COST_LAB_URL ?? "http://localhost:3000";
const apiKey = process.env.INGESTION_API_KEY;

if (!apiKey) throw new Error("INGESTION_API_KEY is required to seed usage events");

let stored = 0;
for (const event of usageEvents) {
  const response = await fetch(`${endpoint}/api/v1/usage-events`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({
      external_event_id: event.externalEventId,
      timestamp: event.timestamp,
      project: event.project,
      module: event.module,
      workflow: event.workflow,
      task: event.task,
      provider: event.provider,
      model: event.model,
      environment: event.environment,
      usage: {
        input_tokens: event.inputTokens,
        cached_input_tokens: event.cachedInputTokens,
        output_tokens: event.outputTokens,
        reasoning_tokens: event.reasoningTokens,
        tool_calls: event.toolCalls,
      },
      latency_ms: event.latencyMs,
      retry_count: event.retryCount,
      status: event.status,
      request_id: event.requestId,
      trace_id: event.traceId,
      prompt_version: event.promptVersion,
      metadata: event.metadata,
      raw_usage: event.rawUsage,
    }),
  });
  if (response.ok) stored += 1;
  else console.warn(`Seed event ${event.externalEventId} failed with ${response.status}`);
}

console.log(`Seed complete: ${stored}/${usageEvents.length} usage events accepted`);
