import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import type { AttemptTelemetryInput } from "../lib/ai-telemetry/cost-lab-adapter";
import { RepositoryRoutingTelemetry } from "../lib/ai-telemetry/d1-usage-telemetry";
import { routerAttemptToUsagePayload } from "../lib/ai-telemetry/reconcile-router-attempts";
import { actualEstimatedCost } from "../lib/ai-routing/execution-controller";
import {
  createCompanyProfileWebSearchDiscoverer,
  SearchDiscoveryError,
} from "../lib/competitive-intelligence/search-discovery";
import { createCompanyProfileTavilyDiscoverer } from "../lib/competitive-intelligence/tavily-discovery";
import { sourceTypeFromStoredCosts } from "../lib/cost-source";
import {
  evaluateCostLabTelemetry,
} from "../lib/cost-lab-telemetry-status";
import { sanitizeTelemetryObject } from "../lib/d1-usage-repository";
import type {
  StoredIngestionResult,
  UsageRepository,
} from "../lib/ingestion-service";
import type { RateDefinition } from "../lib/types";
import type { UsageEventPayload } from "../lib/usage-schema";

const rate: RateDefinition = {
  id: "rate-test",
  provider: "openai",
  providerName: "OpenAI",
  model: "gpt-5-mini",
  name: "GPT-5 mini",
  billingUnit: "per million tokens",
  inputRate: 1,
  cachedInputRate: 0.1,
  outputRate: 2,
  reasoningRate: 2,
  unitRate: 0,
  currency: "USD",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  sourceUrl: "",
  sourceNote: "",
  sourceType: "verified",
  lastVerifiedAt: "2026-07-29",
  status: "active",
};

function usageRepository() {
  const rows: Array<{
    id: string;
    payload: UsageEventPayload;
    calculationStatus: StoredIngestionResult["calculationStatus"];
    trustedEstimatedCostUsdMicros?: number | null;
  }> = [];
  const issues: Array<Record<string, unknown>> = [];
  const repository: UsageRepository = {
    async findDuplicate(externalEventId) {
      const row = rows.find(
        (item) => item.payload.external_event_id === externalEventId,
      );
      return row
        ? { id: row.id, calculationStatus: row.calculationStatus }
        : null;
    },
    async findRate() {
      return rate;
    },
    async findExchangeRate() {
      return 10;
    },
    async storeEvent(payload, calculation, _rate, options) {
      const row = {
        id: `event-${rows.length + 1}`,
        payload,
        calculationStatus: calculation.status,
        trustedEstimatedCostUsdMicros:
          options?.trustedEstimatedCostUsdMicros,
      };
      rows.push(row);
      return { id: row.id, calculationStatus: calculation.status };
    },
    async createIssue(input) {
      issues.push(input);
    },
  };
  return { repository, rows, issues };
}

function attemptInput(): AttemptTelemetryInput {
  return {
    task: {
      taskId: "task-telemetry-1",
      projectId: "pmm-os",
      moduleId: "competitor-intelligence",
      workflowId: "company-profile-scan",
      taskKind: "extraction",
      qualityTier: "standard",
      input: "PRIVATE_REQUEST_INPUT",
      instructions: "PRIVATE_PROMPT",
    } as AttemptTelemetryInput["task"],
    attempt: {
      attemptNumber: 1,
      attemptType: "primary",
      providerId: "openai",
      modelId: "gpt-5-mini",
      status: "success",
      validationPassed: true,
      estimatedCostUsd: 0.001234,
      providerReportedCostUsd: 0.0015,
      inputTokens: 100,
      cachedInputTokens: 20,
      outputTokens: 10,
      latencyMs: 500,
      providerRequestId: "req-safe",
    },
    invocation: {
      providerId: "openai",
      modelId: "gpt-5-mini",
      rawOutput: "PRIVATE_RESPONSE_OUTPUT",
      inputTokens: 100,
      cachedInputTokens: 20,
      outputTokens: 10,
      providerReportedCostUsd: 0.0015,
      latencyMs: 500,
      providerRequestId: "req-safe",
      status: "success",
    },
    policyVersion: "2.1.0",
    routingReasonCode: "BEST_POLICY_SCORE",
    completedAt: "2026-07-29T15:00:00.000Z",
  };
}

test("internal router telemetry captures usage without a Cost Lab URL or ingestion key", async () => {
  const previousUrl = process.env.COST_LAB_URL;
  const previousKey = process.env.COST_LAB_INGESTION_KEY;
  delete process.env.COST_LAB_URL;
  delete process.env.COST_LAB_INGESTION_KEY;
  try {
    const memory = usageRepository();
    const telemetry = new RepositoryRoutingTelemetry(memory.repository);
    const input = attemptInput();
    const first = await telemetry.reportAttempt(input);
    const duplicate = await telemetry.reportAttempt(input);
    assert.equal(first.ok, true);
    assert.equal(duplicate.ok, true);
    assert.equal(memory.rows.length, 1);
    assert.equal(
      memory.rows[0].payload.external_event_id,
      "task-telemetry-1:1:primary",
    );
    assert.equal(memory.rows[0].payload.timestamp, input.completedAt);
    assert.equal(memory.rows[0].payload.status, "success");
    assert.equal(memory.rows[0].payload.usage.input_tokens, 100);
    assert.equal(memory.rows[0].payload.usage.cached_input_tokens, 20);
    assert.equal(memory.rows[0].trustedEstimatedCostUsdMicros, 1234);
    const serialized = JSON.stringify(memory.rows[0].payload);
    assert.doesNotMatch(
      serialized,
      /PRIVATE_(?:REQUEST_INPUT|PROMPT|RESPONSE_OUTPUT)/,
    );
  } finally {
    if (previousUrl == null) delete process.env.COST_LAB_URL;
    else process.env.COST_LAB_URL = previousUrl;
    if (previousKey == null) delete process.env.COST_LAB_INGESTION_KEY;
    else process.env.COST_LAB_INGESTION_KEY = previousKey;
  }
});

test("historical router attempts normalize stable dimensions, timestamp, status, and costs", () => {
  const payload = routerAttemptToUsagePayload({
    attemptId: "attempt-1",
    taskId: "task-1",
    attemptNumber: 2,
    attemptType: "fallback",
    providerId: "anthropic",
    modelId: "claude-sonnet-4-5",
    routingReason: "FALLBACK",
    completedAt: "2026-07-29T15:53:24.072Z",
    inputTokens: 1_200,
    cachedInputTokens: 100,
    outputTokens: 300,
    estimatedCostUsdMicros: 9_999,
    reportedCostUsdMicros: 10_500,
    latencyMs: 1_500,
    providerResultStatus: "success",
    validationPassed: 0,
    failureCategory: "OUTPUT_VALIDATION_FAILED",
    retryReason: "Primary response failed validation",
    providerErrorCode: null,
    safeErrorMessage: null,
    providerRequestId: "req-1",
    responseCategory: "structured",
    validationCategory: "schema",
    projectId: "pmm-os",
    moduleId: "competitor-intelligence",
    workflowId: "company-profile-scan",
    taskKind: "extraction",
    qualityTier: "high",
    policyVersion: "2.1.0",
  }, "production");
  assert.equal(payload.external_event_id, "task-1:2:fallback");
  assert.equal(payload.timestamp, "2026-07-29T15:53:24.072Z");
  assert.equal(payload.status, "partial");
  assert.deepEqual(
    [
      payload.project,
      payload.module,
      payload.provider,
      payload.model,
    ],
    [
      "pmm-os",
      "competitor-intelligence",
      "anthropic",
      "claude-sonnet-4-5",
    ],
  );
  assert.equal(payload.metadata.provider_reported_cost_usd, 0.0105);
});

test("cached input is charged once as a separate normalized category", () => {
  const cost = actualEstimatedCost(
    {
      providerId: "openai",
      modelId: "gpt-5-mini",
      rawOutput: {},
      inputTokens: 100,
      cachedInputTokens: 20,
      outputTokens: 10,
      latencyMs: 1,
      status: "success",
    },
    {
      costProfile: {
        inputUsdPerMillionTokens: 1,
        cachedInputUsdPerMillionTokens: 0.1,
        outputUsdPerMillionTokens: 2,
      },
    } as Parameters<typeof actualEstimatedCost>[1],
  );
  assert.equal(cost, 0.000122);
});

test("provider-reported cost never becomes invoice-confirmed", () => {
  assert.equal(
    sourceTypeFromStoredCosts({
      providerReportedCostUsdMicros: 1_000,
      confirmedCostUsdMicros: null,
    }),
    "provider-reported",
  );
  assert.equal(
    sourceTypeFromStoredCosts({
      providerReportedCostUsdMicros: 1_000,
      confirmedCostUsdMicros: 900,
    }),
    "confirmed",
  );
});

test("telemetry health degrades split ledgers and accepts fully mapped ledgers", () => {
  const base = {
    total_router_attempts: 2,
    recent_router_attempts: 2,
    total_usage_events: 2,
    recent_usage_events: 2,
    last_router_attempt_at: "2026-07-29T12:00:00.000Z",
    last_cost_lab_ingestion_at: "2026-07-29T12:00:01.000Z",
    last_router_usage_at: "2026-07-29T12:00:00.000Z",
  };
  const mapped = evaluateCostLabTelemetry({
    ...base,
    unmapped_router_attempts: 0,
  });
  const split = evaluateCostLabTelemetry({
    ...base,
    unmapped_router_attempts: 1,
    last_router_usage_at: "2026-07-29T11:00:00.000Z",
  });
  assert.equal(mapped.status, "operational");
  assert.equal(split.status, "degraded");
  assert.equal(split.internal_sink, "degraded");
  assert.match(split.repair_endpoint, /reconcile-router-attempts/);
});

test("successful OpenAI search usage is recorded even when cited-output validation fails", async () => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-only-key";
  const events: UsageEventPayload[] = [];
  try {
    const discover = createCompanyProfileWebSearchDiscoverer({
      now: () => new Date("2026-07-29T16:00:00.000Z"),
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            id: "resp-search-1",
            status: "completed",
            model: "gpt-5-mini-2026-06-01",
            usage: {
              input_tokens: 120,
              input_tokens_details: { cached_tokens: 20 },
              output_tokens: 30,
              output_tokens_details: { reasoning_tokens: 5 },
            },
            output: [
              {
                type: "message",
                content: [{ type: "output_text", text: "Uncited result" }],
              },
              { type: "web_search_call", action: { sources: [] } },
            ],
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "x-request-id": "req-search-1",
            },
          },
        )) as typeof fetch,
      telemetry: {
        async reportUsageEvent(payload) {
          events.push(payload);
          return { ok: true, eventId: "event-search-1" };
        },
      },
    });
    await assert.rejects(
      discover({
        companyName: "Acme",
        websiteUrl: "https://example.com",
        telemetryContext: {
          scanId: "scan-1",
          traceId: "scan-1",
          externalEventId: "scan-1:search-grounded-discovery:1",
        },
      }),
      (error: unknown) =>
        error instanceof SearchDiscoveryError &&
        error.code === "SEARCH_DISCOVERY_EMPTY",
    );
    assert.equal(events.length, 1);
    assert.equal(events[0].status, "partial");
    assert.equal(events[0].model, "gpt-5-mini-2026-06-01");
    assert.equal(events[0].request_id, "req-search-1");
    assert.equal(events[0].metadata.response_status, "completed");
    assert.equal(events[0].metadata.message_count, 1);
    assert.equal(events[0].metadata.citation_count, 0);
    assert.deepEqual(events[0].usage, {
      input_tokens: 100,
      cached_input_tokens: 20,
      output_tokens: 30,
      reasoning_tokens: 5,
      image_units: 0,
      audio_units: 0,
      tool_calls: 0,
      page_count: 0,
      search_count: 1,
      credit_count: 0,
      browser_minutes: 0,
    });
    assert.doesNotMatch(JSON.stringify(events[0]), /Uncited result|Acme/);
  } finally {
    if (previousKey == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  }
});

test("OpenAI search uses a low context and honors an injected timeout", async () => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-only-key";
  let requestBody: Record<string, unknown> | null = null;
  try {
    const discover = createCompanyProfileWebSearchDiscoverer({
      timeoutMs: 5,
      fetcher: (async (_input, init) => {
        requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      }) as typeof fetch,
    });
    await assert.rejects(
      discover({ companyName: "Acme", websiteUrl: "https://example.com" }),
      (error: unknown) =>
        error instanceof SearchDiscoveryError &&
        error.code === "SEARCH_DISCOVERY_TIMEOUT",
    );
    const capturedRequest = requestBody as unknown as Record<string, unknown>;
    const tools = capturedRequest.tools as Array<Record<string, unknown>>;
    assert.equal(tools[0].search_context_size, "low");
    assert.equal(capturedRequest.max_tool_calls, 6);
    assert.equal(capturedRequest.max_output_tokens, 6_000);
    assert.deepEqual(capturedRequest.reasoning, { effort: "low" });
  } finally {
    if (previousKey == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  }
});

test("Tavily discovery is skipped without a configured API key", async () => {
  const previousKey = process.env.TAVILY_API_KEY;
  delete process.env.TAVILY_API_KEY;
  try {
    const discover = createCompanyProfileTavilyDiscoverer();
    await assert.rejects(
      discover({ companyName: "Acme", websiteUrl: "https://example.com" }),
      (error: unknown) =>
        error instanceof SearchDiscoveryError &&
        error.code === "SEARCH_DISCOVERY_NOT_CONFIGURED",
    );
  } finally {
    if (previousKey == null) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = previousKey;
  }
});

test("Tavily discovery merges cited results across queries and reports credit usage", async () => {
  const previousKey = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "test-only-key";
  const events: UsageEventPayload[] = [];
  const requests: Array<{ query: string; body: Record<string, unknown> }> = [];
  try {
    const discover = createCompanyProfileTavilyDiscoverer({
      now: () => new Date("2026-08-07T00:00:00.000Z"),
      fetcher: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        requests.push({ query: String(body.query), body });
        return new Response(JSON.stringify({
          answer: "Acme sells widgets.",
          request_id: "tavily-req-1",
          usage: { credits: 2 },
          results: [
            { title: "Acme — About", url: "https://example.com/about", content: "Acme profile" },
            { title: "Reddit thread", url: "https://reddit.com/r/acme", content: "chatter" },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      },
      telemetry: {
        async reportUsageEvent(payload) {
          events.push(payload);
          return { ok: true, eventId: "event-tavily-1" };
        },
      },
    });
    const result = await discover({
      companyName: "Acme",
      websiteUrl: "https://example.com",
      telemetryContext: { scanId: "scan-1", traceId: "scan-1", externalEventId: "scan-1:tavily:1" },
    });
    assert.equal(result.providerId, "tavily");
    assert.equal(result.citations.length, 1);
    assert.equal(result.citations[0].url, "https://example.com/about");
    assert.match(result.reportText, /Acme sells widgets\./);
    assert.equal(requests[0].body.search_depth, "advanced");
    assert.equal(requests[0].body.include_usage, true);
    assert.equal(events.length, 1);
    assert.equal(events[0].provider, "tavily");
    assert.equal(events[0].usage.credit_count, requests.length * 2);
    assert.equal(events[0].request_id, "tavily-req-1");
    assert.equal(events[0].workflow, "company-profile-scan");
    await discover({
      companyName: "Acme", websiteUrl: "https://example.com", topics: ["security policy"],
      telemetryContext: { scanId: "gap", traceId: "gap", externalEventId: "gap:1", workflowId: "ci-evidence-gap-search" },
    });
    assert.equal(events[1].workflow, "ci-evidence-gap-search");
    assert.equal(events[1].usage.search_count, 1, "gap search makes only one advanced Tavily query");
  } finally {
    if (previousKey == null) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = previousKey;
  }
});

test("Cost Lab storage drops prompt, output, evidence-body, and credential fields", () => {
  assert.deepEqual(
    sanitizeTelemetryObject({
      input_tokens: 10,
      provider_request_id: "req-1",
      prompt: "private prompt",
      request_input: "private input",
      response_output: "private output",
      evidence_body: "private evidence",
      api_key: "secret",
      nested: { private: true },
    }),
    {
      input_tokens: 10,
      provider_request_id: "req-1",
    },
  );
});

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory()
      ? sourceFiles(path)
      : entry.isFile() && entry.name.endsWith(".ts")
        ? [path]
        : [];
  });
}

test("paid provider fetches remain confined to routed adapters or the instrumented search wrapper", () => {
  const root = join(process.cwd(), "lib");
  const paidFetchFiles = sourceFiles(root)
    .filter((path) => {
      const source = readFileSync(path, "utf8");
      return (
        /fetcher|fetch\)/.test(source) &&
        (source.includes("authorization: `Bearer") ||
          source.includes("Authorization: `Bearer") ||
          source.includes('"x-api-key":'))
      );
    })
    .map((path) => relative(process.cwd(), path))
    .sort();
  assert.deepEqual(paidFetchFiles, [
    "lib/ai-providers/anthropic-provider.ts",
    "lib/ai-providers/gemini-provider.ts",
    "lib/ai-providers/openai-provider.ts",
    "lib/competitive-intelligence/search-discovery.ts",
    "lib/competitive-intelligence/tavily-discovery.ts",
    // Settings > Provider keys: one free, read-only call that checks a pasted key is accepted. No usage is generated.
    "lib/credentials/verify.ts",
    // Balance reads only: Firecrawl and Tavily do not charge for them.
    "lib/provider-credits.ts",
    // Slack connector: Slack's Web API with the workspace's bot token. Slack does not charge per call.
    "lib/slack/client.ts",
  ]);
});
