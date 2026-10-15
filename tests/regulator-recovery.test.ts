import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { detectDataSourceType, mirrorToProfileUrls, normalizeDataSources, resolveDataSources } from "../lib/competitive-intelligence/data-sources";
import { CiValidationError, type CiCompanyProfileScan } from "../lib/competitive-intelligence/types";

// Real D1 (Miniflare) with the released migrations: the one-active-scan index is a SQL rule.
async function openRepository() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
    "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
  );
  return { mf, db, repository: new D1CompetitiveIntelligenceRepository(db as unknown as D1Database) };
}

const scan = (id: string, startedAt: string, status: CiCompanyProfileScan["status"] = "collecting"): CiCompanyProfileScan => ({
  id, companyId: "esma", trigger: "manual", status, companyUpdatedAt: startedAt, taskId: null, feedbackToken: null,
  providerId: null, modelId: null, policyVersion: null, instructionVersion: "1", schemaVersion: "1", scanVersion: "1",
  safeErrorCode: null, unresolvedReason: null, reviewOutcome: null, startedAt, completedAt: null, evidence: [], suggestions: [],
});

async function seedCompany(db: Awaited<ReturnType<typeof openRepository>>["db"], scanState = "scanning") {
  await db.prepare("INSERT INTO ci_companies (id, name, slug, category, scan_state, website_url, product_urls_json, social_urls_json) VALUES ('esma', 'ESMA', 'esma', 'industry_governance', ?, 'https://www.esma.europa.eu/', '[\"https://www.esma.europa.eu/press-news\"]', '[\"https://www.linkedin.com/company/esma\"]')").bind(scanState).run();
}

test("a scan stuck in analyzing is failed once it is stale, and a new scan can start", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    await seedCompany(db);
    await repository.createCompanyProfileScanRun(scan("stuck", "2026-09-15T10:00:00.000Z", "analyzing"));
    // Starting another scan closes the stale one first instead of hitting the unique index.
    await repository.createCompanyProfileScanRun(scan("retry", new Date().toISOString()));
    const rows = (await db.prepare("SELECT id, status, safe_error_code AS code FROM ci_company_profile_scan_runs ORDER BY id").all<{ id: string; status: string; code: string | null }>()).results;
    assert.equal(rows.map((row: { id: string; status: string; code: string | null }) => `${row.id}:${row.status}:${row.code}`).join("|"), "retry:collecting:null|stuck:failed:PROFILE_SCAN_STALE");
    const company = await db.prepare("SELECT scan_state AS state FROM ci_companies WHERE id = 'esma'").first<{ state: string }>();
    assert.equal(company?.state, "failed");
  } finally {
    await mf.dispose();
  }
});

test("a scan that is genuinely running still blocks a second one with a plain message", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    await seedCompany(db);
    await repository.createCompanyProfileScanRun(scan("live", new Date().toISOString(), "analyzing"));
    await assert.rejects(
      () => repository.createCompanyProfileScanRun(scan("second", new Date().toISOString())),
      (error: unknown) => (error as { code?: string }).code === "COMPANY_PROFILE_SCAN_CONFLICT" && !/COMPANY_PROFILE/.test((error as Error).message),
    );
  } finally {
    await mf.dispose();
  }
});

test("data sources derive from the URL lists until edited, then the stored list wins and the lists follow", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    await seedCompany(db, "active");
    const before = await repository.getCompany("esma");
    assert.equal(before?.dataSources.map((source) => `${source.type} ${source.url}`).join("|"), "website https://www.esma.europa.eu/|website https://www.esma.europa.eu/press-news|linkedin https://www.linkedin.com/company/esma");
    const edited = normalizeDataSources([{ url: "https://www.esma.europa.eu/press-news" }, { url: "https://instagram.com/esma", type: "instagram" }, { url: "https://example.org/feed", type: "other" }]);
    await repository.updateCompanyDataSources("esma", { dataSources: edited, ...mirrorToProfileUrls(edited, "https://www.esma.europa.eu/") });
    const after = await repository.getCompany("esma");
    assert.equal(after?.dataSources.map((source) => source.type).join(), "website,instagram,other");
    assert.equal(after?.productUrls.join(), "https://www.esma.europa.eu/press-news,https://example.org/feed");
    assert.equal(after?.socialUrls.join(), "https://instagram.com/esma");
  } finally {
    await mf.dispose();
  }
});

test("data source input is validated, typed and de-duplicated", () => {
  assert.equal(detectDataSourceType("https://www.linkedin.com/company/x"), "linkedin");
  assert.equal(detectDataSourceType("https://instagram.com/x"), "instagram");
  assert.equal(detectDataSourceType("https://regulator.org/news"), "website");
  const sources = normalizeDataSources([{ url: "https://a.org/x" }, { url: "https://a.org/x", type: "other" }, { url: "  " }, { type: "website" }]);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].type, "other");
  assert.throws(() => normalizeDataSources("nope"), CiValidationError);
  assert.throws(() => normalizeDataSources([{ url: "ftp://a.org" }]));
  assert.deepEqual(resolveDataSources([], { websiteUrl: null, productUrls: [], socialUrls: [], updateSourceUrls: [] }), []);
});

test("an analysis that throws leaves the scan unresolved instead of stuck in analyzing", async () => {
  const { analyzeCompanyProfileEvidence } = await import("../lib/competitive-intelligence/profile-scan");
  const updates: { status: string; safeErrorCode?: string | null }[] = [];
  const repository = {
    async updateCompanyProfileScanRun(_id: string, update: { status: string; safeErrorCode?: string | null }) { updates.push(update); },
    async listCompanyKnowledgeItems() { throw new Error("database went away"); },
  };
  const result = await analyzeCompanyProfileEvidence({
    company: { id: "esma", name: "ESMA", websiteUrl: "https://www.esma.europa.eu/", legalEntities: [], productUrls: [], socialUrls: [], notes: null, validatedFields: [], category: "industry_governance", updateSources: [] } as never,
    scanId: "scan-1",
    evidenceDocuments: [],
    repository: repository as never,
  });
  assert.equal(result.status, "unresolved");
  assert.equal(updates.at(-1)?.status, "unresolved");
  assert.equal(updates.at(-1)?.safeErrorCode, "PROFILE_ANALYSIS_FAILED");
});

test("regulator website data sources become official monitored sources, and removed ones stop being collected", async () => {
  const { loadCiService } = await import("./helpers/server-module");
  const created: Record<string, unknown>[] = [];
  const toggled: [string, boolean][] = [];
  const Service = loadCiService();
  const service = new Service({
    now: () => new Date("2026-10-15T12:00:00Z"),
    repository: {
      getCompany: async () => ({ id: "esma", category: "industry_governance", status: "active", websiteUrl: "https://www.esma.europa.eu/", dataSources: [{ type: "website", url: "https://www.esma.europa.eu/old" }] }),
      updateCompanyDataSources: async () => undefined,
      listSources: async () => [{ canonicalUrl: "https://www.esma.europa.eu/old", enabled: true }],
      createSource: async (input: Record<string, unknown>) => { created.push(input); return input; },
      setSourceEnabledByUrl: async (_id: string, url: string, enabled: boolean) => { toggled.push([url, enabled]); },
    } as never,
  });
  await service.updateCompanyDataSources("esma", { dataSources: [{ url: "https://www.esma.europa.eu/press-news", type: "website" }, { url: "https://www.linkedin.com/company/esma", type: "linkedin" }] });
  assert.equal(created.length, 1);
  assert.equal(created[0].canonicalUrl, "https://www.esma.europa.eu/press-news");
  assert.equal(created[0].isOfficialSource, true);
  assert.equal(JSON.stringify(toggled), JSON.stringify([["https://www.esma.europa.eu/old", false]]));
});
