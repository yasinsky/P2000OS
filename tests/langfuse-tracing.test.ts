import assert from "node:assert/strict";
import test from "node:test";
import {
  InMemorySpanExporter,
  type ReadableSpan,
} from "@opentelemetry/sdk-trace-base";
import type { LangfuseClient } from "@langfuse/client";
import type { AiTaskRequest } from "../lib/ai-routing/contracts";
import { createModelProfile, StaticModelRegistry } from "../lib/ai-routing/model-registry";
import { ModulePolicyRegistry } from "../lib/ai-routing/module-policy-registry";
import { InMemoryRoutingRepository } from "../lib/ai-routing/repository";
import { SharedAiReasoningRouter } from "../lib/ai-routing/router";
import { routingPolicyV1 } from "../lib/ai-routing/routing-policy";
import { DeterministicMockProvider, type MockResponse } from "../lib/ai-providers/mock-provider";
import { ProviderAdapterRegistry } from "../lib/ai-providers/registry";
import { NoopRoutingTelemetry } from "../lib/ai-telemetry/cost-lab-adapter";
import {
  createLangfuseAiTaskTracer,
  langfuseConfigFromEnv,
  langfuseTraceIdForTask,
  maskSecrets,
} from "../lib/ai-telemetry/langfuse-tracer";

const exporter = new InMemorySpanExporter();
const scores: Array<Record<string, unknown>> = [];
const flushes: Promise<unknown>[] = [];
// Real Langfuse span processor (propagation, app-root marking, masking) with an in-memory exporter.
const tracer = createLangfuseAiTaskTracer(
  { publicKey: "pk-lf-test", secretKey: "sk-lf-test", environment: "test", waitUntil: (promise) => flushes.push(promise) },
  {
    exporter,
    scores: { score: { create: (score: Record<string, unknown>) => scores.push(score) }, flush: async () => {} } as unknown as LangfuseClient,
  },
);

function harness(responses: MockResponse[] = []) {
  exporter.reset();
  scores.length = 0;
  flushes.length = 0;
  const models = ["fast", "balanced", "reasoning", "structured"].map((kind) =>
    createModelProfile({ providerId: "mock", modelId: kind, displayName: kind, kind: kind as "fast" }),
  );
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(models),
    modulePolicies: new ModulePolicyRegistry(),
    adapters: new ProviderAdapterRegistry([new DeterministicMockProvider("mock", responses)]),
    repository: new InMemoryRoutingRepository(),
    telemetry: new NoopRoutingTelemetry(),
    tracer,
    now: () => new Date("2026-07-26T12:00:00Z"),
  });
  return { router, scores, flushes };
}

function task(overrides: Partial<AiTaskRequest> = {}): AiTaskRequest {
  return {
    taskId: crypto.randomUUID(),
    moduleId: "competitor-intelligence",
    workflowId: "wf-launch-review",
    workflowContext: { workflowId: "wf-launch-review", stepName: "extract-change" },
    taskKind: "extraction",
    input: "A competitor launched a new enterprise plan.",
    instructions: "Extract the material change.",
    outputFormat: "structured",
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } },
    dataSensitivity: "public",
    requiresJsonSchema: true,
    maxCostUsd: 0.25,
    metadata: { email_id: "email-1" },
    ...overrides,
  };
}

const attr = (span: ReadableSpan, key: string) => span.attributes[key];
const json = (span: ReadableSpan, key: string) => JSON.parse(String(attr(span, key)));
const metadata = (span: ReadableSpan, key: string) => attr(span, `langfuse.observation.metadata.${key}`);
async function exported() {
  await Promise.all(flushes);
  return exporter.getFinishedSpans();
}
const byName = (spans: ReadableSpan[], name: string) => spans.filter((span) => span.name === name);

test("a routed task becomes one trace: root chain, model selection, generation, and validation", async () => {
  const { router, flushes } = harness();
  const request = task();
  const result = await router.execute(request);
  assert.equal(result.status, "completed");

  const spans = await exported();
  const [root] = byName(spans, "competitor-intelligence.extract-change");
  assert.ok(root, "root observation is named after module and workflow step");
  assert.equal(root.spanContext().traceId, await langfuseTraceIdForTask(request.taskId));
  assert.equal(attr(root, "langfuse.observation.type"), "chain");
  assert.equal(attr(root, "langfuse.trace.name"), "competitor-intelligence.extract-change");
  assert.equal(attr(root, "session.id"), "wf-launch-review");
  assert.deepEqual(attr(root, "langfuse.trace.tags"), ["competitor-intelligence", "task:extraction"]);
  assert.equal(attr(root, "langfuse.observation.input"), request.input);
  assert.deepEqual(json(root, "langfuse.observation.output"), result.output);

  const [selection] = byName(spans, "select-model");
  const [generation] = byName(spans, "generate-output");
  const [validation] = byName(spans, "validate-output");
  for (const child of [selection, generation, validation]) {
    assert.equal(child.parentSpanContext?.spanId, root.spanContext().spanId);
    assert.equal(child.spanContext().traceId, root.spanContext().traceId);
    // Propagated attributes reach every observation.
    assert.equal(attr(child, "session.id"), "wf-launch-review");
  }
  assert.equal(json(selection, "langfuse.observation.output").selected.modelId, result.selectedModelId);

  assert.equal(attr(generation, "langfuse.observation.type"), "generation");
  assert.equal(attr(generation, "langfuse.observation.model.name"), result.selectedModelId);
  assert.deepEqual(json(generation, "langfuse.observation.usage_details"), { input: 100, output: 25 });
  assert.ok(json(generation, "langfuse.observation.cost_details").total > 0);
  const messages = json(generation, "langfuse.observation.input");
  assert.deepEqual(messages.map((message: { role: string }) => message.role), ["system", "user"]);
  assert.match(messages[1].content, /Extract the material change[\s\S]*enterprise plan/);

  assert.equal(attr(validation, "langfuse.observation.type"), "evaluator");
  assert.equal(json(validation, "langfuse.observation.output").passed, true);
  assert.equal(attr(root, "langfuse.environment"), "test");
  assert.equal(attr(root, "langfuse.internal.is_app_root"), true);
  assert.equal(metadata(root, "email_id"), "email-1");
  assert.equal(flushes.length, 1, "spans are flushed through waitUntil once per task");
});

test("retries and repairs appear as sibling generations with warning and error levels", async () => {
  const { router } = harness([
    { status: "success", rawOutput: '{"wrong":' },
    { status: "success", rawOutput: { ok: true } },
  ]);
  const result = await router.execute(task());
  assert.equal(result.attempts[1].attemptType, "repair");

  const spans = await exported();
  const [first] = byName(spans, "generate-output");
  const [repair] = byName(spans, "repair-output");
  assert.ok(first && repair);
  assert.equal(metadata(repair, "attempt_type"), "repair");
  const validations = byName(spans, "validate-output");
  assert.deepEqual(validations.map((span) => attr(span, "langfuse.observation.level") ?? "DEFAULT"), ["WARNING", "DEFAULT"]);
});

test("provider failures mark the generation and unresolved root as errors", async () => {
  const { router } = harness([{ status: "provider_error", errorCode: "PROVIDER_REQUEST_REJECTED", errorMessage: "bad request" }]);
  const result = await router.execute(task({ retryPolicyOverride: { maxTotalAttempts: 1 } }));
  assert.equal(result.status, "unresolved");
  const spans = await exported();
  const [generation] = byName(spans, "generate-output");
  assert.equal(attr(generation, "langfuse.observation.level"), "ERROR");
  assert.equal(attr(generation, "langfuse.observation.status_message"), "bad request");
  const [root] = byName(spans, "competitor-intelligence.extract-change");
  assert.equal(attr(root, "langfuse.observation.level"), "ERROR");
  assert.equal(json(root, "langfuse.observation.output").status, "unresolved");
});

test("feedback is recorded as scores on the task's deterministic trace", async () => {
  const { router } = harness();
  const result = await router.execute(task());
  await router.submitFeedback({
    taskId: result.taskId,
    feedbackToken: result.feedbackToken!,
    moduleId: result.moduleId,
    outcome: "accepted_with_edits",
    scores: { correctness: 4 },
    comments: "Minor wording fix.",
  });
  const traceId = await langfuseTraceIdForTask(result.taskId);
  assert.deepEqual(
    scores.map((score) => [score.traceId, score.name, score.value, score.dataType]),
    [
      [traceId, "feedback_outcome", "accepted_with_edits", "CATEGORICAL"],
      [traceId, "feedback_correctness", 4, "NUMERIC"],
    ],
  );
});

test("secrets are masked and tracing stays off without credentials", () => {
  assert.deepEqual(
    maskSecrets({ header: "Bearer abc.def-123", nested: ["key sk-proj-ABCDEFGHIJKLMNOPQRST", 3] }),
    { header: "Bearer [redacted]", nested: ["key [redacted-key]", 3] },
  );
  assert.equal(langfuseConfigFromEnv({}), undefined);
  assert.equal(langfuseConfigFromEnv({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk", LANGFUSE_TRACING_ENABLED: "false" }), undefined);
  assert.equal(
    langfuseConfigFromEnv({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk", LANGFUSE_HOST: "https://us.cloud.langfuse.com" })?.baseUrl,
    "https://us.cloud.langfuse.com",
  );
});
