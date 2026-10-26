import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import { prepareReadingCapture, searchEvidenceGap } from "../lib/competitive-intelligence/gap-search";
import { SearchDiscoveryError } from "../lib/competitive-intelligence/search-discovery";
import { answerEvidenceQuestion, READING_TASKS } from "../lib/competitive-intelligence/evidence-chat";
import { CiValidationError } from "../lib/competitive-intelligence/types";
import { deriveStatements, withoutDismissed } from "../lib/statements";
import { knowledgeCompanyIds, toScopeCompany } from "../lib/scope";
import { ciErrorResponse, readRequestObject } from "../lib/competitive-intelligence/http";

const company = { id: "acme", name: "Acme", websiteUrl: "https://acme.example" };
const text = "Acme offers an enterprise security plan with audit trails and regional data storage.";
const result = {
  providerId: "tavily" as const, modelId: "test", queries: ["Acme security"], reportText: "Provider synthesis must never become source evidence.",
  citations: [{ url: "https://acme.example/security", title: "Acme security" }],
};

test("approved gap search returns uncaptured links with search time, never provider synthesis or stored text", async () => {
  const asked: unknown[] = [];
  const found = await searchEvidenceGap("security policy", company, {
    discover: async (input) => { asked.push(input); return result; }, now: () => new Date("2026-10-26T12:00:00Z"), id: () => "id",
  });
  assert.equal(found.sources.length, 1);
  assert.equal(found.searchedAt, "2026-10-26T12:00:00.000Z");
  assert.equal("reportText" in found, false);
  assert.deepEqual((asked[0] as { topics: string[] }).topics, ["security policy"]);
  assert.equal(JSON.stringify(asked).includes(text), false);
  await assert.rejects(searchEvidenceGap("x".repeat(301), company, { discover: async () => { throw new Error("must not run"); } }), /300 characters/);
  await assert.rejects(searchEvidenceGap("?", { ...company, websiteUrl: null }, { discover: async () => result }), /website/);
  await assert.rejects(searchEvidenceGap("?", company, { discover: async () => { throw new SearchDiscoveryError("Provider unavailable.", "SEARCH_FAILED"); } }), /Nothing was captured.*retry/);
  const empty = await searchEvidenceGap("?", company, { discover: async () => ({ ...result, citations: [] }) });
  assert.equal(empty.sources.length, 0);
});

test("URL review uses the existing bounded collector with paid rendering disabled and has no storage side effect", async () => {
  let requested: unknown;
  const document = { status: "captured" as const, requestedUrl: "https://acme.example/security", finalUrl: "https://acme.example/security", httpStatus: 200, contentType: "text/plain", etag: null, lastModified: null, title: "Security", language: null, originalContent: text, normalizedContent: text, originalHash: "h", normalizedHash: "h", transport: "direct" as const, providerCredits: null };
  const draft = await prepareReadingCapture("https://acme.example/security", company.id, {
    acquire: async (_url, options) => {
      requested = options;
      return document;
    },
  });
  assert.deepEqual(requested, { renderer: null });
  assert.equal(draft.content, text);
  assert.equal("publishedAt" in draft, false);
  await assert.rejects(prepareReadingCapture(document.finalUrl, company.id, { acquire: async () => ({ ...document, normalizedContent: " " }) }), /Nothing was captured/);
  await assert.rejects(prepareReadingCapture(document.finalUrl, company.id, { acquire: async () => ({ ...document, status: "unchanged" }) }), /Nothing was captured/);
  await assert.rejects(prepareReadingCapture("http://127.0.0.1/private", company.id, { acquire: async () => { throw new Error("must not fetch"); } }), /public|private|local/i);
});

test("reading tasks keep the exact supplied citation contract and do not run search", async () => {
  const statements = deriveStatements([{ id: "e1", companyId: company.id, companyName: company.name, title: "Security", content: text }]);
  for (const task of READING_TASKS) {
    const requests: Record<string, unknown>[] = [];
    const answer = await answerEvidenceQuestion("What security is supported?", statements, {
      task, router: { execute: async (input: Record<string, unknown>) => { requests.push(input); return { status: "completed", taskId: "t", output: { answer: "The security claim is supported.", citations: ["e1#0"] } }; } } as never,
    });
    assert.equal(answer.citations[0], statements[0].id);
    assert.equal(requests[0].dataSensitivity, "confidential");
    assert.equal(requests[0].maxCostUsd, 0.05);
    assert.equal((requests[0].metadata as { reading_task: string }).reading_task, task);
    assert.equal(JSON.stringify(requests[0].input).includes(text), true);
    assert.equal("tools" in requests[0], false);
  }
});

test("gap -> approved search -> reviewed capture -> stored Statements -> cited reading persists in D1", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql") && !name.startsWith("0019")).sort()) {
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    await db.prepare("INSERT INTO ci_companies (id, name, slug, website_url) VALUES ('acme', 'Acme', 'acme', 'https://acme.example')").run();
    await db.prepare("INSERT INTO ci_companies (id, name, slug, status) VALUES ('archived', 'Archived', 'archived', 'archived')").run();
    await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url) VALUES ('reg', 'Regulator', 'reg', 'industry_governance', 'https://reg.example')").run();
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>("lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } });
    const repository = new D1CompetitiveIntelligenceRepository(db);
    const Service = loadCiService();
    let id = 0, searches = 0, preparations = 0;
    const service = new Service({ repository, id: () => `reading-${++id}` });
    const route = loadServerModule<typeof import("../app/api/v1/competitive-intelligence/reading-search/route")>(
      "app/api/v1/competitive-intelligence/reading-search/route.ts", {
        "@/lib/competitive-intelligence/http": { ciErrorResponse, readRequestObject },
        "@/lib/competitive-intelligence/types": { CiValidationError },
        "@/lib/competitive-intelligence/repository": { getCiRepository: () => repository },
        "@/lib/competitive-intelligence/service": { getCompetitiveIntelligenceService: () => service },
        "@/lib/competitive-intelligence/search-discovery-server": { discoverCompanyProfileWithWebSearch: async () => { searches++; return result; } },
        "@/lib/competitive-intelligence/gap-search": { searchEvidenceGap, prepareReadingCapture: async (url: string, companyId: string) => { preparations++; return { companyId, originalUrl: url, content: text, title: "Reviewed security", retrievedAt: "2026-10-26" }; } },
        "@/lib/scope": { knowledgeCompanyIds, toScopeCompany },
        "@/lib/statements": { deriveStatements, withoutDismissed },
      },
    );
    const post = (body: Record<string, unknown>) => route.POST(new Request("https://test.invalid/reading-search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId: "acme", scope: "acme", ...body }) }));
    const count = async () => (await db.prepare("SELECT COUNT(*) AS n FROM ci_evidence").first<{ n: number }>())?.n;
    assert.equal((await post({ action: "search", question: "security" })).status, 400);
    assert.equal((await post({ action: "search", approved: true, question: "security", scope: "none" })).status, 400);
    assert.equal((await post({ action: "search", approved: true, question: "security", companyId: "archived" })).status, 400);
    assert.equal(searches, 0);
    const found = await post({ action: "search", approved: true, question: "security" });
    assert.equal(found.status, 200);
    assert.equal(searches, 1);
    assert.equal(await count(), 0);
    assert.equal((await post({ action: "prepare", url: result.citations[0].url })).status, 200);
    assert.equal(preparations, 1);
    assert.equal(await count(), 0, "cancel/discard needs no rollback because search and prepare never store evidence");
    assert.equal((await post({ action: "capture", title: "Reviewed security", content: text, originalUrl: result.citations[0].url })).status, 400);
    assert.equal(await count(), 0);
    const captured = await post({ action: "capture", shareWithDataset: true, title: "Reviewed security", content: text, originalUrl: result.citations[0].url });
    assert.equal(captured.status, 201);
    const value = await captured.json() as { evidenceId: string; statements: ReturnType<typeof deriveStatements> };
    assert.equal(await count(), 1);
    assert.equal(value.statements[0].text, text);
    assert.equal((await repository.getEvidence(value.evidenceId))?.originalUrl, result.citations[0].url);
    assert.equal((await repository.getEvidence(value.evidenceId))?.publishedAt, null, "search/retrieval date is not publication date");
    const answer = await answerEvidenceQuestion("Security?", value.statements, { task: "statements", router: { execute: async () => ({ status: "completed", taskId: "mock", output: { answer: "Supported by the captured source.", citations: [value.statements[0].id] } }) } as never });
    assert.equal(answer.status, "completed");
    assert.equal(answer.citations[0], value.statements[0].id);
    assert.equal((await repository.listStatementSources({ evidenceIds: [value.evidenceId] }))[0].content, text);
    const regulatorySearch = { action: "search", approved: true, question: "reporting deadline", companyId: "reg" };
    assert.equal((await post({ ...regulatorySearch, marketContext: false })).status, 400);
    assert.equal((await post({ ...regulatorySearch, marketContext: "false" })).status, 400);
    assert.equal(searches, 1, "hidden or malformed regulatory inclusion is rejected before the provider");
    assert.equal((await post({ ...regulatorySearch, marketContext: true })).status, 200);
    assert.equal(searches, 2, "regulatory search is independent of the selected competitor subset");
    assert.equal((await post({ action: "prepare", companyId: "reg", marketContext: false, url: result.citations[0].url })).status, 400);
    assert.equal(preparations, 1);
  } finally { await mf.dispose(); }
});
