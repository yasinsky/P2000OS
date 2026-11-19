import assert from "node:assert/strict";
import test from "node:test";
import {
  AnthropicProviderAdapter,
  prepareAnthropicOutputSchema,
} from "../lib/ai-providers/anthropic-provider";
import type { ModelInvocationRequest } from "../lib/ai-providers/adapter";
import { OpenAiProviderAdapter } from "../lib/ai-providers/openai-provider";
import {
  createModelProfile,
  createProviderModelProfiles,
} from "../lib/ai-routing/model-registry";

function invocation(providerId: string): ModelInvocationRequest {
  return {
    model: createModelProfile({
      providerId,
      modelId: providerId === "openai" ? "gpt-test" : "claude-test",
      displayName: "Test",
      kind: "reasoning",
    }),
    systemInstructions: "Return the requested result.",
    taskInstructions: "Extract the launch.",
    input: { announcement: "A product launched." },
    outputSchema: {
      type: "object",
      properties: { launched: { type: "boolean" } },
      required: ["launched"],
      additionalProperties: false,
    },
    outputFormat: "structured",
    maxOutputTokens: 300,
    reasoningEffort: "low",
    timeoutMs: 1_000,
    idempotencyKey: "task-1:1:primary",
  };
}

test("OpenAI adapter invokes Responses API and normalizes structured output", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const adapter = new OpenAiProviderAdapter({
    apiKey: "openai-test-key",
    baseUrl: "https://openai.test/v1/",
    fetch: async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          id: "resp_123",
          model: "gpt-test",
          status: "completed",
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: '{"launched":true}' }],
            },
          ],
          usage: {
            input_tokens: 120,
            output_tokens: 14,
            input_tokens_details: { cached_tokens: 20 },
            output_tokens_details: { reasoning_tokens: 4 },
          },
        }),
        { status: 200, headers: { "x-request-id": "req_123" } },
      );
    },
  });

  const result = await adapter.invoke(invocation("openai"));
  const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(capturedUrl, "https://openai.test/v1/responses");
  assert.equal(headers.Authorization, "Bearer openai-test-key");
  assert.equal(headers["Idempotency-Key"], "task-1:1:primary");
  assert.equal(body.store, false);
  assert.deepEqual(body.reasoning, { effort: "low" });
  assert.equal(
    ((body.text as { format: { type: string } }).format.type),
    "json_schema",
  );
  assert.equal(JSON.stringify(body).includes("openai-test-key"), false);
  assert.equal(result.status, "success");
  assert.deepEqual(result.parsedOutput, { launched: true });
  assert.equal(result.inputTokens, 100);
  assert.equal(result.cachedInputTokens, 20);
  assert.equal(result.outputTokens, 14);
  assert.equal(result.reasoningTokens, 4);
  assert.equal(result.providerRequestId, "req_123");
});

test("OpenAI adapter batches ordered 1536-dimension semantic embeddings", async () => {
  let capturedUrl = "";
  let capturedBody: Record<string, unknown> = {};
  const adapter = new OpenAiProviderAdapter({
    apiKey: "openai-test-key",
    baseUrl: "https://openai.test/v1",
    fetch: async (input, init) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        model: "embedding-test",
        data: [
          { index: 1, embedding: Array(1536).fill(.2) },
          { index: 0, embedding: Array(1536).fill(.1) },
        ],
        usage: { prompt_tokens: 12, total_tokens: 12 },
      }), { status: 200, headers: { "x-request-id": "req_embed" } });
    },
  });
  const request = invocation("openai");
  request.model = createModelProfile({ providerId: "openai", modelId: "embedding-test", displayName: "Embedding", kind: "embedding" });
  request.input = { inputs: ["first", "second"] };
  request.outputSchema = undefined;
  request.outputFormat = "json";
  const result = await adapter.invoke(request);
  assert.equal(capturedUrl, "https://openai.test/v1/embeddings");
  assert.deepEqual(capturedBody.input, ["first", "second"]);
  assert.equal(capturedBody.dimensions, 1536);
  assert.equal((result.parsedOutput as number[][])[0]![0], .1);
  assert.equal((result.parsedOutput as number[][])[1]![0], .2);
  assert.equal(result.inputTokens, 12);
});

test("OpenAI adapter preserves usage when a response exhausts its output budget", async () => {
  const adapter = new OpenAiProviderAdapter({
    apiKey: "openai-test-key",
    fetch: async () => new Response(JSON.stringify({
      id: "resp_incomplete",
      model: "gpt-test",
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      usage: {
        input_tokens: 90,
        output_tokens: 300,
        input_tokens_details: { cached_tokens: 10 },
        output_tokens_details: { reasoning_tokens: 260 },
      },
    }), { status: 200 }),
  });
  const result = await adapter.invoke(invocation("openai"));
  assert.equal(result.errorCode, "PROVIDER_RESPONSE_INCOMPLETE");
  assert.equal(result.inputTokens, 80);
  assert.equal(result.cachedInputTokens, 10);
  assert.equal(result.outputTokens, 300);
  assert.equal(result.reasoningTokens, 260);
});

test("provider schema preflight rejects oversized contracts before a paid call", async () => {
  let calls = 0;
  const adapter = new OpenAiProviderAdapter({
    apiKey: "openai-test-key",
    fetch: async () => {
      calls += 1;
      return new Response("{}", { status: 200 });
    },
  });
  const request = invocation("openai");
  request.outputSchema = {
    type: "string",
    enum: Array.from({ length: 1_001 }, (_, index) => `evidence-${index}`),
  };
  const result = await adapter.invoke(request);
  assert.equal(calls, 0);
  assert.equal(result.errorCode, "PROVIDER_REQUEST_REJECTED");
  assert.match(result.errorMessage ?? "", /rejected before provider invocation/);
});

test("Anthropic adapter invokes Messages API and normalizes cache usage", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const adapter = new AnthropicProviderAdapter({
    apiKey: "anthropic-test-key",
    baseUrl: "https://anthropic.test/v1/",
    fetch: async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          id: "msg_123",
          model: "claude-test",
          type: "message",
          content: [{ type: "text", text: '{"launched":true}' }],
          stop_reason: "end_turn",
          usage: {
            input_tokens: 80,
            cache_creation_input_tokens: 10,
            cache_read_input_tokens: 30,
            output_tokens: 12,
          },
        }),
        { status: 200, headers: { "request-id": "req_456" } },
      );
    },
  });

  const request = invocation("anthropic");
  request.outputSchema = {
    type: "object",
    properties: {
      suggestions: {
        type: "array",
        minItems: 1,
        maxItems: 18,
        items: {
          type: "object",
          properties: {
            confidence: { type: "number", minimum: 0, maximum: 100 },
            rationale: { type: "string", minLength: 1, maxLength: 500 },
          },
          required: ["confidence", "rationale"],
          additionalProperties: false,
        },
      },
    },
    required: ["suggestions"],
    additionalProperties: false,
  };
  const originalSchema = JSON.stringify(request.outputSchema);
  const result = await adapter.invoke(request);
  const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(capturedUrl, "https://anthropic.test/v1/messages");
  assert.equal(headers["x-api-key"], "anthropic-test-key");
  assert.equal(headers["anthropic-version"], "2023-06-01");
  assert.equal(
    (
      body.output_config as {
        format: { type: string };
      }
    ).format.type,
    "json_schema",
  );
  const sentSchema = (
    body.output_config as {
      format: { schema: unknown };
    }
  ).format.schema;
  const serializedSchema = JSON.stringify(sentSchema);
  assert.doesNotMatch(
    serializedSchema,
    /"(?:minItems|maxItems|minLength|maxLength|minimum|maximum)":/,
  );
  assert.match(serializedSchema, /Application-enforced constraints/);
  assert.equal(JSON.stringify(request.outputSchema), originalSchema);
  assert.equal(JSON.stringify(body).includes("anthropic-test-key"), false);
  assert.equal(result.status, "success");
  assert.deepEqual(result.parsedOutput, { launched: true });
  assert.equal(result.inputTokens, 90);
  assert.equal(result.cachedInputTokens, 30);
  assert.equal(result.outputTokens, 12);
  assert.equal(result.providerRequestId, "req_456");
});

test("Anthropic schema preparation recursively preserves supported structure", () => {
  const schema = {
    type: "object",
    properties: {
      values: {
        type: "array",
        maxItems: 3,
        items: { type: "string", enum: ["one", "two"] },
      },
    },
    required: ["values"],
    additionalProperties: false,
  };
  const prepared = prepareAnthropicOutputSchema(schema);
  assert.deepEqual(
    (prepared as typeof schema).properties.values.items.enum,
    ["one", "two"],
  );
  assert.equal(JSON.stringify(prepared).includes('"maxItems"'), false);
  assert.equal(JSON.stringify(schema).includes('"maxItems"'), true);
});

test("provider adapters normalize authentication failures without throwing", async () => {
  const adapter = new OpenAiProviderAdapter({
    apiKey: "bad-test-key",
    fetch: async () =>
      new Response(
        JSON.stringify({ error: { message: "Invalid API key" } }),
        { status: 401 },
      ),
  });
  const result = await adapter.invoke(invocation("openai"));
  assert.equal(result.status, "provider_error");
  assert.equal(result.errorCode, "PROVIDER_AUTH_ERROR");
  assert.equal(result.errorMessage, "Invalid API key");
});

test("configured provider credentials add both providers to reasoning", () => {
  const profiles = createProviderModelProfiles({
    OPENAI_API_KEY: "openai-test-key",
    ANTHROPIC_API_KEY: "anthropic-test-key",
  });
  assert.deepEqual(
    profiles.map((profile) => profile.providerId).sort(),
    ["anthropic", "openai"],
  );
  for (const profile of profiles) {
    assert.equal(profile.supportedTaskKinds.includes("reasoning"), true);
    assert.equal(profile.capabilities.jsonSchema, true);
    assert.equal(profile.tags?.includes("production-provider"), true);
    assert.equal(profile.dataPolicy.confidentialDataApproval, undefined);
  }
});

test("confidential provider approval requires a complete explicit attestation", () => {
  const incomplete = createProviderModelProfiles({
    OPENAI_API_KEY: "openai-test-key",
    OPENAI_CONFIDENTIAL_DATA_APPROVED: "true",
    OPENAI_DATA_RETENTION_MODE: "zero_data_retention",
  });
  assert.equal(incomplete[0]?.dataPolicy.confidentialDataApproval, undefined);

  const invalidMode = createProviderModelProfiles({
    OPENAI_API_KEY: "openai-test-key",
    OPENAI_CONFIDENTIAL_DATA_APPROVED: "true",
    OPENAI_DATA_RETENTION_MODE: "not-a-real-mode",
    OPENAI_CONFIDENTIAL_DATA_APPROVAL_REF: "ADR-EMAIL-AI-001",
  });
  assert.equal(invalidMode[0]?.dataPolicy.confidentialDataApproval, undefined);

  const approved = createProviderModelProfiles({
    OPENAI_API_KEY: "openai-test-key",
    OPENAI_CONFIDENTIAL_DATA_APPROVED: "true",
    OPENAI_DATA_RETENTION_MODE: "zero_data_retention",
    OPENAI_CONFIDENTIAL_DATA_APPROVAL_REF: "ADR-EMAIL-AI-001",
    OPENAI_DATA_REGION: "approved-project-region",
  });
  assert.deepEqual(approved[0]?.dataPolicy, {
    allowedSensitivityLevels: ["public", "internal", "confidential"],
    region: "approved-project-region",
    confidentialDataApproval: {
      retentionMode: "zero_data_retention",
      approvalReference: "ADR-EMAIL-AI-001",
    },
  });
});

test("Anthropic schema preparation turns a nullable enum into a union", () => {
  const prepared = prepareAnthropicOutputSchema({
    type: "object",
    properties: { complianceType: { type: ["string", "null"], enum: ["mandatory", "guidance", null] } },
  }) as { properties: { complianceType: unknown } };
  assert.deepEqual(prepared.properties.complianceType, {
    anyOf: [{ type: "string", enum: ["mandatory", "guidance"] }, { type: "null" }],
  });
});
