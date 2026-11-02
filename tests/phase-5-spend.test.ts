import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { GeminiProviderAdapter } from "../lib/ai-providers/gemini-provider";
import { ProviderAdapterRegistry } from "../lib/ai-providers/registry";
import { DeterministicMockProvider } from "../lib/ai-providers/mock-provider";
import { evaluateCandidates } from "../lib/ai-routing/candidate-selector";
import type { AiTaskRequest } from "../lib/ai-routing/contracts";
import { validEconomyOrder } from "../lib/ai-routing/economy-order";
import { createProviderModelProfiles } from "../lib/ai-routing/model-registry";
import { ModulePolicyRegistry } from "../lib/ai-routing/module-policy-registry";
import { routingPolicyV1 } from "../lib/ai-routing/routing-policy";
import { normalizeTaskRequest } from "../lib/ai-routing/task-normalizer";
import { spendTotals } from "../lib/cost-lab-metrics";
import { creditRateMicros, creditRow, fetchFirecrawlBalance, fetchTavilyBalance } from "../lib/provider-credits";
import { captureCredits } from "../lib/competitive-intelligence/doc-discovery/capture-credits";

const keys = { OPENAI_API_KEY: "openai-test", GEMINI_API_KEY: "gemini-test" };
const noEvidence = { async getPerformanceEvidence() { return null; } };

function task(overrides: Partial<AiTaskRequest>) {
  return normalizeTaskRequest({
    taskId: crypto.randomUUID(),
    moduleId: "competitor-intelligence",
    taskKind: "classification",
    input: { items: ["A public release note"] },
    instructions: "Label each item.",
    outputFormat: "structured",
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } }, additionalProperties: false },
    qualityTier: "economy",
    latencyPreference: "background",
    dataSensitivity: "public",
    requiresJsonSchema: true,
    maxCostUsd: 0.05,
    maxLatencyMs: 120_000,
    ...overrides,
  }, routingPolicyV1, new ModulePolicyRegistry().get("competitor-intelligence")).task;
}

async function candidates(overrides: Partial<AiTaskRequest>, economyOrder?: string[]) {
  const adapters = new ProviderAdapterRegistry([new DeterministicMockProvider("google"), new DeterministicMockProvider("openai")]);
  return evaluateCandidates(task(overrides), createProviderModelProfiles(keys), { policy: routingPolicyV1, adapters, performance: noEvidence, economyOrder });
}

test("the free tier exists only with a key and takes public evidence only", () => {
  assert.equal(createProviderModelProfiles({ OPENAI_API_KEY: "x" }).some((profile) => profile.providerId === "google"), false);
  const gemini = createProviderModelProfiles(keys).find((profile) => profile.providerId === "google")!;
  assert.deepEqual(gemini.dataPolicy.allowedSensitivityLevels, ["public"]);
  assert.equal(gemini.costProfile.inputUsdPerMillionTokens, 0);
});

test("anything drawn from emails or uploads never reaches the free tier", async () => {
  for (const dataSensitivity of ["internal", "confidential", "restricted"] as const) {
    const google = (await candidates({ dataSensitivity })).find((candidate) => candidate.providerId === "google")!;
    assert.equal(google.eligible, false, dataSensitivity);
    assert.ok(google.exclusionReasons.includes("DATA_POLICY_RESTRICTION"));
  }
});

test("the free tier is kept to economy tasks", async () => {
  const google = (await candidates({ qualityTier: "standard", maxCostUsd: 0.25 })).find((candidate) => candidate.providerId === "google")!;
  assert.ok(google.exclusionReasons.includes("MODEL_ECONOMY_ONLY"));
});

test("economy tasks follow the order of use set in Settings", async () => {
  assert.equal((await candidates({}, ["google", "openai", "anthropic"]))[0].providerId, "google");
  assert.equal((await candidates({}, ["openai", "google", "anthropic"]))[0].providerId, "openai");
  assert.equal(validEconomyOrder(["openai", "google", "anthropic"]), true);
  assert.equal(validEconomyOrder(["openai", "openai", "anthropic"]), false);
});

test("the Gemini adapter asks for structured output and reads the reply", async () => {
  let sent: { url: string; body: Record<string, unknown> } | null = null;
  const adapter = new GeminiProviderAdapter({
    apiKey: "gemini-test",
    fetch: async (url, init) => {
      sent = { url: String(url), body: JSON.parse(String(init?.body)) };
      return Response.json({ id: "r1", choices: [{ finish_reason: "stop", message: { content: "{\"ok\":true}" } }], usage: { prompt_tokens: 12, completion_tokens: 4 } });
    },
  });
  const model = createProviderModelProfiles(keys).find((profile) => profile.providerId === "google")!;
  const request = { model, taskInstructions: "Label.", input: {}, outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } }, additionalProperties: false }, outputFormat: "structured" as const, timeoutMs: 1_000, idempotencyKey: "k" };
  const result = await adapter.invoke(request);
  assert.equal(result.status, "success");
  assert.deepEqual(result.parsedOutput, { ok: true });
  assert.equal(result.inputTokens, 12);
  assert.equal(sent!.url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.equal((sent!.body.response_format as { type: string }).type, "json_schema");

  const limited = new GeminiProviderAdapter({ apiKey: "gemini-test", fetch: async () => Response.json({ error: { message: "Quota exceeded" } }, { status: 429 }) });
  assert.equal((await limited.invoke(request)).status, "provider_error");
});

test("spend totals group by company and by task, keeping shared work visible", () => {
  const totals = spendTotals([
    { workflow: "ci-signals-op1", companyName: "Acme", costUsd: 0.4, credits: 0 },
    { workflow: "ci-signals-op2", companyName: "Beta", costUsd: 0.1, credits: 0 },
    { workflow: "public-source-collection", companyName: null, costUsd: 0.2, credits: 30 },
  ]);
  assert.deepEqual(totals.byCompany.map((row) => row.label), ["Acme", "Shared · not linked to a company", "Beta"]);
  const signals = totals.byTask.find((row) => row.label === "Signal extraction")!;
  assert.equal(Math.round(signals.costUsd * 100), 50);
  assert.equal(totals.byTask.find((row) => row.label === "Public source collection")?.credits, 30);
});

test("credits come live where the provider reports them, else from records against the plan", async () => {
  assert.equal(creditRateMicros({ monthlyCredits: 3_000, monthlyPriceUsd: 16 }), 5_333);
  assert.equal(creditRateMicros({ monthlyCredits: 1_000, monthlyPriceUsd: 0 }), 0);
  const firecrawl = await fetchFirecrawlBalance("k", async () => Response.json({ success: true, data: { remainingCredits: 400, planCredits: 500, billingPeriodEnd: "2026-11-30T00:00:00Z" } }));
  assert.deepEqual(firecrawl, { plan: null, limit: 500, remaining: 400, used: 100, resetsOn: "2026-11-30" });
  const tavily = await fetchTavilyBalance("k", async () => Response.json({ account: { current_plan: "Researcher", plan_usage: 250, plan_limit: 1_000 } }));
  assert.deepEqual(tavily, { plan: "Researcher", limit: 1_000, used: 250, remaining: 750, resetsOn: null });
  assert.equal(await fetchTavilyBalance("k", async () => new Response("nope", { status: 401 })), null);
  const toppedUp = await fetchFirecrawlBalance("k", async () => Response.json({ data: { remainingCredits: 1_234, planCredits: 1_000 } }));
  assert.equal(toppedUp?.used, null);
  assert.equal(toppedUp?.remaining, 1_234);
  assert.equal(creditRow("browserless", { monthlyCredits: 1_000, monthlyPriceUsd: 0 }, null, 40).remaining, 960);
  assert.equal(creditRow("tavily", null, tavily, 3).source, "live");
  assert.equal(captureCredits("browserless", null, 65_000), 3);
  assert.equal(captureCredits("firecrawl", 5, 1_000), 5);
});

test("a plan price values new credit usage, which then counts towards the cap", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
        if (sql.trim()) await db.prepare(sql).run();
      }
    }
    const { saveCreditPlan, readCreditPlans } = await import("../lib/provider-credits");
    const { readMonthlyCap } = await import("../lib/monthly-cap");
    const { readEconomyOrder, saveEconomyOrder } = await import("../lib/ai-routing/economy-order");
    const { RepositoryUsageEventTelemetry } = loadServerModule<typeof import("../lib/ai-telemetry/d1-usage-telemetry")>("lib/ai-telemetry/d1-usage-telemetry.ts", {});
    const { D1UsageRepository } = await import("../lib/d1-usage-repository");
    await saveCreditPlan(db, "browserless", { monthlyCredits: 1_000, monthlyPriceUsd: 10 });
    assert.deepEqual(await readCreditPlans(db), { browserless: { monthlyCredits: 1_000, monthlyPriceUsd: 10 } });
    const telemetry = new RepositoryUsageEventTelemetry(new D1UsageRepository(db));
    const now = new Date();
    const result = await telemetry.reportUsageEvent({
      external_event_id: "browserless:test", timestamp: now.toISOString(), project: "pmm-os", module: "competitor-intelligence",
      workflow: "documentation-discovery", task: "page-capture", provider: "browserless", model: "browserless-page", environment: "test",
      usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, image_units: 0, audio_units: 0, tool_calls: 1, page_count: 1, search_count: 0, credit_count: 3, browser_minutes: 0 },
      latency_ms: 70_000, retry_count: 0, status: "success", trace_id: "t", metadata: { operation: "page-capture" }, raw_usage: {},
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(Math.round((await readMonthlyCap(db, now)).spentUsd * 100), 3);
    assert.deepEqual(await readEconomyOrder(db), ["google", "openai", "anthropic"]);
    await saveEconomyOrder(db, ["openai", "google", "anthropic"]);
    assert.deepEqual(await readEconomyOrder(db), ["openai", "google", "anthropic"]);

    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const ci = new D1CompetitiveIntelligenceRepository(db);
    const at = now.toISOString();
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(at, at).run();
    for (const [id, metadata] of [["web", { acquisition: "public_source" }], ["mail", { acquisition: "user_submitted_text", emailId: "m" }], ["bare", {}]] as const) {
      await db.prepare(`INSERT INTO ci_evidence (id, company_id, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json)
        VALUES (?, 'acme', ?, 'text/plain', ?, 'x', 'x', ?, ?, ?)`).bind(id, id, at, id, id, JSON.stringify(metadata)).run();
    }
    assert.equal((await ci.listPrivateEvidenceIds(["web", "mail", "bare"])).sort().join(","), "bare,mail");
  } finally {
    await mf.dispose();
  }
});
