// Simulated provider failures only: the real router runs against a scripted provider and a scripted
// fetch. No network, no key, no credit is used. Each state must give a plain message with a next
// step and leave nothing half-saved.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import { resolveChatSelection } from "../lib/competitive-intelligence/chat-selection";
import { CiValidationError } from "../lib/competitive-intelligence/types";
import { ciErrorResponse, readRequestObject } from "../lib/competitive-intelligence/http";
import { explainProblem } from "../lib/problem-hints";
import { createModelProfile, StaticModelRegistry } from "../lib/ai-routing/model-registry";
import { ModulePolicyRegistry } from "../lib/ai-routing/module-policy-registry";
import { InMemoryRoutingRepository } from "../lib/ai-routing/repository";
import { SharedAiReasoningRouter } from "../lib/ai-routing/router";
import { routingPolicyV1 } from "../lib/ai-routing/routing-policy";
import { DeterministicMockProvider } from "../lib/ai-providers/mock-provider";
import { ProviderAdapterRegistry } from "../lib/ai-providers/registry";
import { D1DossierRepository } from "../lib/competitive-intelligence/dossier-repository";
import { DossierService } from "../lib/competitive-intelligence/dossier-service";

const now = new Date("2026-10-19T12:00:00.000Z");

/** The four provider states a person can meet, as the provider adapter reports them. */
const PROVIDER_STATES = {
  unavailable: { response: { status: "provider_error", errorCode: "PROVIDER_UNAVAILABLE", errorMessage: "HTTP 503", rawOutput: undefined }, code: "PROVIDER_UNAVAILABLE", expect: /No AI attempt produced a usable answer/ },
  quota: { response: { status: "provider_error", errorCode: "PROVIDER_RATE_LIMIT", errorMessage: "HTTP 429 quota exceeded", rawOutput: undefined }, code: "PROVIDER_RATE_LIMIT", expect: /rate limit was hit/ },
  blocked: { response: { status: "provider_error", errorCode: "PROVIDER_AUTH_ERROR", errorMessage: "HTTP 403", rawOutput: undefined }, code: "PROVIDER_AUTH_ERROR", expect: /rejected the connected key/ },
  timeout: { response: { status: "timeout", rawOutput: undefined }, code: "PROVIDER_TIMEOUT", expect: /timed out/ },
} as const;

function failingRouter(response: (typeof PROVIDER_STATES)[keyof typeof PROVIDER_STATES]["response"], approved = true) {
  const adapter = new DeterministicMockProvider("mock", [response as never]);
  const models = ["fast", "balanced", "reasoning", "structured"].map((modelId) => {
    const profile = createModelProfile({ providerId: "mock", modelId, displayName: modelId, kind: modelId as "fast" });
    // Chat-selected excerpts are confidential, so the scripted model carries an approval like a configured one.
    if (approved) profile.dataPolicy.confidentialDataApproval = { retentionMode: "zero_data_retention", approvalReference: "test-approval" };
    return profile;
  });
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(models),
    modulePolicies: new ModulePolicyRegistry(),
    adapters: new ProviderAdapterRegistry([adapter]),
    repository: new InMemoryRoutingRepository(),
    telemetry: { async reportAttempt() { return { ok: true }; } },
    now: () => now,
  });
  return { router, adapter };
}

async function migrate(mf: Miniflare) {
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  return db as unknown as D1Database;
}

const newMiniflare = () => new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
const count = async (db: D1Database, table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

// --- AI: Timeline candidates ------------------------------------------------------------

for (const [name, state] of Object.entries(PROVIDER_STATES)) {
  test(`candidate extraction, provider ${name}: plain reason, a next step, and no event saved`, async () => {
    const mf = newMiniflare();
    try {
      const db = await migrate(mf);
      const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>("lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } });
      const eventsModule = loadServerModule<typeof import("../lib/competitive-intelligence/events-repository")>("lib/competitive-intelligence/events-repository.ts", { "./repository": { getCiRepository: () => ({}) } });
      const { CiEventService } = loadServerModule<typeof import("../lib/competitive-intelligence/event-service")>("lib/competitive-intelligence/event-service.ts", { "./events-repository": eventsModule });
      const repository = new D1CompetitiveIntelligenceRepository(db);
      const events = new eventsModule.D1EventRepository(db);
      await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self) VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', 0)").run();
      const content = "Acme releases its new enterprise product on 12 March 2026 for all users.";
      await db.prepare("INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash) VALUES ('ev', 'acme', 'Chat', '2026-03-12', ?, ?, 'o', 'n')").bind(content, content).run();
      const { router, adapter } = failingRouter(state.response);
      let counter = 0;
      const service = new CiEventService({ repository, events, router: router as never, now: () => now, id: () => `id-${++counter}` });
      const endpoint = loadServerModule<typeof import("../app/api/v1/competitive-intelligence/chat/events/route")>("app/api/v1/competitive-intelligence/chat/events/route.ts", {
        "@/lib/competitive-intelligence/http": { ciErrorResponse, readRequestObject },
        "@/lib/competitive-intelligence/chat-selection": { resolveChatSelection },
        "@/lib/competitive-intelligence/repository": { getCiRepository: () => repository },
        "@/lib/competitive-intelligence/event-service-server": { getEventService: () => service },
        "@/lib/competitive-intelligence/types": { CiValidationError },
      });
      const requestId = "12345678-1234-4234-8234-123456789012";
      const response = await endpoint.POST(new Request("https://test/chat/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "Find dates", statementIds: ["ev#0"], scope: "acme", approved: true, requestId }) }));
      assert.equal(response.status, 200, "a provider failure is a result the panel can show, not a crashed request");
      const body = await response.json() as { sets: { status: string; reason?: string }[] };
      assert.equal(body.sets[0].status, "unresolved");
      assert.ok(adapter.invocations.length > 0, "the scripted provider was used, not a real one");
      // The words the panel shows: plain explanation first, the setting that fixes it second.
      const hint = explainProblem({ message: body.sets[0].reason });
      assert.ok(hint, `no plain explanation for: ${body.sets[0].reason}`);
      assert.match(hint!.message, state.expect);
      assert.match(hint!.message, /[Rr]etry|[Rr]eplace|Wait|add a second provider/, "the message says what to do next");
      // Nothing half-saved: no event, no candidate set left proposed, the operation records the failure.
      assert.equal(await count(db, "ci_events"), 0);
      const operation = await db.prepare("SELECT state, retryable FROM ci_operations ORDER BY created_at DESC LIMIT 1").first<{ state: string; retryable: number }>();
      assert.equal(operation?.state, "unresolved");
      assert.equal(operation?.retryable, 1, "the failure can be retried");
    } finally { await mf.dispose(); }
  });
}

// --- AI: dossier recomposition ----------------------------------------------------------

for (const [name, state] of Object.entries(PROVIDER_STATES)) {
  test(`dossier composition, provider ${name}: labelled deterministic version, reason kept, nothing invented`, async () => {
    const mf = newMiniflare();
    try {
      const db = await migrate(mf);
      const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>("lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } });
      const ci = new D1CompetitiveIntelligenceRepository(db);
      const dossiers = new D1DossierRepository(db, ci);
      await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at) VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)").bind(now.toISOString(), now.toISOString()).run();
      const { router, adapter } = failingRouter(state.response);
      let counter = 0;
      const service = new DossierService({ ci, dossiers, resolveRouter: () => router as never, now: () => now, id: () => `id-${++counter}` });
      const versionsBefore = await count(db, "ci_dossiers");
      let outcome: Awaited<ReturnType<typeof service.compose>> | null = null;
      let thrown: unknown = null;
      try { outcome = await service.compose("acme"); } catch (error) { thrown = error; }
      // Either a clearly labelled deterministic version or a clean refusal, never a silent half-save.
      if (outcome) {
        assert.equal(outcome.compositionMode, "deterministic");
        const reason = outcome.proseReport.reason ?? "";
        assert.match(reason, state.expect, "the version names the real cause, not citation validation");
        assert.ok(reason.length > 0, "the version says why there is no AI prose");
        assert.equal(await count(db, "ci_dossiers"), versionsBefore + 1);
        const stored = await dossiers.getDossier("acme", outcome.version);
        assert.match(stored!.markdown, /Deterministic dossier: structured lists from accepted material, no AI prose\./);
      } else {
        assert.ok(thrown, "composition either saves a labelled version or fails visibly");
        assert.equal(await count(db, "ci_dossiers"), versionsBefore, "a refused composition saves nothing");
      }
      void adapter;
    } finally { await mf.dispose(); }
  });
}

// --- Capture: fetch faults --------------------------------------------------------------

const html = (main: string) => `<!doctype html><html lang="en"><head><title>Acme</title></head><body><main>${main}</main></body></html>`;

const FETCH_STATES = {
  unavailable: { respond: async () => { throw new TypeError("fetch failed"); }, status: "failed", code: "SOURCE_FETCH_FAILED", expect: /could not be reached/ },
  quota: { respond: async () => new Response("slow down", { status: 429 }), status: "blocked", code: "SOURCE_HTTP_ERROR", expect: /limiting automated access/ },
  blocked: { respond: async () => new Response("forbidden", { status: 403 }), status: "blocked", code: "AUTHENTICATION_REQUIRED", expect: /blocks automated access or needs a login/ },
  timeout: { respond: async () => { throw Object.assign(new Error("The operation timed out"), { name: "TimeoutError" }); }, status: "failed", code: "SOURCE_TIMEOUT", expect: /took too long/ },
} as const;

for (const [name, state] of Object.entries(FETCH_STATES)) {
  test(`capture, source ${name}: saved failure reads back in plain words with a next step; no evidence saved`, async () => {
    const mf = newMiniflare();
    try {
      const db = await migrate(mf);
      const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>("lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } });
      const repository = new D1CompetitiveIntelligenceRepository(db);
      await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self) VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', 0)").run();
      const requested: string[] = [];
      const fetcher = async (input: unknown) => {
        const url = String(input);
        requested.push(url);
        if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
        return state.respond();
      };
      let counter = 0;
      const Service = loadCiService();
      const service = new Service({ repository, fetcher: fetcher as never, now: () => now, id: () => `id-${++counter}` });
      const source = await service.createSource("acme", { url: "https://acme.com/blog", label: "Blog" });
      const requestId = "77777777-7777-4777-8777-777777777777";
      await assert.rejects(service.scanSource(source.id, { requestId }));
      assert.ok(requested.some((url) => !url.endsWith("/robots.txt")), "the scripted fetch was used, not the network");
      const read = await service.sourceScanResult(source.id, requestId);
      assert.equal(read.status, state.status);
      assert.equal(read.code, state.code);
      assert.equal(read.evidenceId, null);
      // The words the Capture button shows after a reload come from the saved code.
      const hint = explainProblem({ code: read.code, message: read.message });
      assert.match(hint?.message ?? "", state.expect);
      assert.match(hint!.message, /[Cc]apture again|Retry|upload|Connect a page-fetching/, "the message says what to do next");
      assert.equal(await count(db, "ci_evidence"), 0, "nothing half-saved");
      // The failure is a visible issue the person can open, and a later request can retry it.
      assert.ok(await count(db, "ci_operational_issues") >= 1);
    } finally { await mf.dispose(); }
  });
}

// --- No model may read this content ---------------------------------------------------------

test("a model that is not approved for private content explains why and links to the setting; the provider is never called", async () => {
  const { router, adapter } = failingRouter(PROVIDER_STATES.unavailable.response, false);
  const result = await router.execute({
    taskId: crypto.randomUUID(), moduleId: "competitor-intelligence", taskKind: "extraction", input: "A competitor launched a new enterprise plan.",
    instructions: "Extract the material change.", outputFormat: "structured",
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } },
    qualityTier: "standard", latencyPreference: "normal", dataSensitivity: "confidential", requiresJsonSchema: true, maxCostUsd: 0.25,
  } as never);
  assert.equal(result.status, "unresolved");
  assert.equal(adapter.invocations.length, 0, "no private text was sent anywhere");
  const hint = explainProblem({ code: result.failureCode, message: result.unresolvedReason });
  assert.match(hint?.message ?? "", /approved for this kind of content/);
  assert.ok(hint?.fix, "a next step is offered");
});
