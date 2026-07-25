import assert from "node:assert/strict";
import test from "node:test";
import { isValidIngestionKey } from "../lib/api-auth";
import { selectRateVersion } from "../lib/rate-selection";
import type { RateDefinition } from "../lib/types";
import { usageEventPayloadSchema } from "../lib/usage-schema";

const validPayload = {
  external_event_id: "evt_pmm_001239",
  timestamp: "2026-07-19T10:24:00Z",
  project: "pmm-os",
  module: "competitor-intelligence",
  workflow: "daily-competitor-scan",
  task: "classify-page-change",
  provider: "openai",
  model: "gpt-5-mini",
  environment: "development",
  usage: { input_tokens: 4280, cached_input_tokens: 3100, output_tokens: 380, reasoning_tokens: 0, tool_calls: 0 },
  latency_ms: 1830,
  retry_count: 0,
  status: "success",
};

test("accepts a normalized usage payload", () => {
  const parsed = usageEventPayloadSchema.safeParse(validPayload);
  assert.equal(parsed.success, true);
});

test("rejects malformed usage payloads with useful paths", () => {
  const parsed = usageEventPayloadSchema.safeParse({ ...validPayload, usage: { input_tokens: -4 } });
  assert.equal(parsed.success, false);
  if (!parsed.success) assert.match(parsed.error.issues[0].path.join("."), /usage\.input_tokens/);
});

test("selects the rate active at the event timestamp", () => {
  const base: RateDefinition = { id: "old", provider: "openai", providerName: "OpenAI", model: "m", name: "Model", billingUnit: "per million tokens", inputRate: 1, cachedInputRate: 0, outputRate: 2, reasoningRate: 0, unitRate: 0, currency: "USD", effectiveFrom: "2026-01-01", effectiveTo: "2026-07-01", sourceUrl: "", sourceNote: "", sourceType: "verified", lastVerifiedAt: "2026-01-01", status: "expired" };
  const selected = selectRateVersion([{ ...base }, { ...base, id: "new", effectiveFrom: "2026-07-01", effectiveTo: null, status: "active" }], "openai", "m", "2026-07-19T10:00:00Z");
  assert.equal(selected?.id, "new");
});

test("failed ingestion authentication is rejected", () => {
  assert.equal(isValidIngestionKey("server-secret", "wrong-secret"), false);
  assert.equal(isValidIngestionKey(undefined, "anything"), false);
  assert.equal(isValidIngestionKey("server-secret", "server-secret"), true);
});
