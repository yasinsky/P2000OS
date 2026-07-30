import { z } from "zod";

const nonNegativeInteger = z.number().int().nonnegative().optional().default(0);

export const usageEventPayloadSchema = z.object({
  external_event_id: z.string().min(3).max(160),
  timestamp: z.string().datetime({ offset: true }),
  project: z.string().min(1).max(80),
  module: z.string().min(1).max(120),
  workflow: z.string().min(1).max(160),
  task: z.string().min(1).max(160),
  provider: z.string().min(1).max(80),
  model: z.string().min(1).max(160),
  environment: z.enum(["development", "test", "staging", "production"]).default("development"),
  usage: z.object({
    input_tokens: nonNegativeInteger,
    cached_input_tokens: nonNegativeInteger,
    output_tokens: nonNegativeInteger,
    reasoning_tokens: nonNegativeInteger,
    image_units: nonNegativeInteger,
    audio_units: nonNegativeInteger,
    tool_calls: nonNegativeInteger,
    page_count: nonNegativeInteger,
    search_count: nonNegativeInteger,
    credit_count: nonNegativeInteger,
    browser_minutes: z.number().nonnegative().optional().default(0),
  }),
  latency_ms: nonNegativeInteger,
  retry_count: nonNegativeInteger,
  status: z.enum(["success", "failed", "partial"]),
  request_id: z.string().max(200).optional(),
  trace_id: z.string().max(200).optional(),
  prompt_version: z.string().max(120).optional(),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional().default({}),
  raw_usage: z.record(z.string(), z.unknown()).optional().default({}),
});

export type UsageEventPayload = z.infer<typeof usageEventPayloadSchema>;
