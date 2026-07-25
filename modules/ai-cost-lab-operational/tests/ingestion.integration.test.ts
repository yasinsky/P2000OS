import assert from "node:assert/strict";
import test from "node:test";
import { ingestUsageEvent, type StoredIngestionResult, type UsageRepository } from "../lib/ingestion-service";
import { rates } from "../lib/seed-data";
import type { RateDefinition } from "../lib/types";
import { usageEventPayloadSchema } from "../lib/usage-schema";

function payload(model = "gpt-5-mini", externalEventId = "evt_integration_001") {
  return usageEventPayloadSchema.parse({
    external_event_id: externalEventId,
    timestamp: "2026-07-19T10:24:00Z",
    project: "pmm-os",
    module: "competitor-intelligence",
    workflow: "daily-competitor-scan",
    task: "classify-page-change",
    provider: "openai",
    model,
    environment: "development",
    usage: { input_tokens: 4280, cached_input_tokens: 3100, output_tokens: 380, reasoning_tokens: 0, tool_calls: 0 },
    latency_ms: 1830,
    retry_count: 0,
    status: "success",
    request_id: "provider-request-id",
    trace_id: "trace-daily-scan-0192",
  });
}

function memoryRepository(): UsageRepository & { rows: Array<Record<string, unknown>>; issues: Array<Record<string, unknown>> } {
  const rows: Array<Record<string, unknown>> = [];
  const issues: Array<Record<string, unknown>> = [];
  return {
    rows,
    issues,
    async findDuplicate(externalEventId) {
      const row = rows.find((item) => item.externalEventId === externalEventId);
      return row ? { id: String(row.id), calculationStatus: row.calculationStatus as StoredIngestionResult["calculationStatus"] } : null;
    },
    async findRate(provider, model) {
      return rates.find((rate) => rate.provider === provider && rate.model === model) ?? null;
    },
    async findExchangeRate() { return 9.42; },
    async storeEvent(input, calculation, rate: RateDefinition | null) {
      const row = { id: `stored-${rows.length + 1}`, externalEventId: input.external_event_id, model: input.model, estimatedCostUsd: calculation.totalUsd, estimatedCostSek: calculation.totalSek, rateVersionId: rate?.id ?? null, calculationStatus: calculation.status };
      rows.push(row);
      return { id: String(row.id), calculationStatus: calculation.status };
    },
    async createIssue(input) { issues.push(input); },
  };
}

test("ingestion performs rate lookup, cost calculation, storage, and exposes a dashboard-ready result", async () => {
  const repository = memoryRepository();
  const result = await ingestUsageEvent(payload(), repository);
  assert.equal(result.calculationStatus, "estimated");
  assert.equal(repository.rows.length, 1);
  assert.equal(repository.rows[0].rateVersionId, "rate-openai-mini-2026-06");
  assert.equal(typeof repository.rows[0].estimatedCostUsd, "number");
  assert.equal(repository.rows[0].calculationStatus, "estimated");
});

test("duplicate external IDs are detected before storage", async () => {
  const repository = memoryRepository();
  await ingestUsageEvent(payload(), repository);
  const duplicate = await ingestUsageEvent(payload(), repository);
  assert.equal(duplicate.duplicate, true);
  assert.equal(repository.rows.length, 1);
});

test("unknown models are stored unresolved and create an issue", async () => {
  const repository = memoryRepository();
  const result = await ingestUsageEvent(payload("unknown-model", "evt_unknown_001"), repository);
  assert.equal(result.calculationStatus, "unresolved");
  assert.equal(repository.rows[0].estimatedCostUsd, null);
  assert.equal(repository.issues.length, 1);
  assert.equal(repository.issues[0].type, "missing rate");
});
