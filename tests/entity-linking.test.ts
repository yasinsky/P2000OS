import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { linkCompanyEntities } from "../lib/competitive-intelligence/entity-linking";

const now = "2026-11-23T10:00:00.000Z";

async function open() {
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
  const ci = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database);
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(now, now).run();
  const all = async <T,>(sql: string, ...params: unknown[]): Promise<T[]> => (await db.prepare(sql).bind(...params).all<T>()).results as T[];
  return { mf, db, ci, all };
}

type Fixture = Awaited<ReturnType<typeof open>>;

const company = { id: "acme", name: "Acme", productUrls: [] as string[], category: "competitor" as const };
const PRODUCTS = [{ url: "https://acme.com/products/atlas", name: "Atlas" }, { url: "https://acme.com/products/annual-reporting", name: "Annual reporting" }];

async function seed(f: Fixture) {
  const signal = (id: string, text: string, state = "accepted") => f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'acme', ?, ?, 1, ?, ?)").bind(id, text, id, state, now).run();
  await signal("s1", "Acme shipped Atlas 4 and works with Rabobank.");
  await signal("s2", "Acme sells annual reporting software.");
  await signal("s3", "A rejected signal about Rabobank and Atlas.", "rejected");
  await f.db.prepare("INSERT INTO ci_events (id, company_id, event_date, event_type, description, state, origin, created_at) VALUES ('e1', 'acme', '2026-10-01', 'partnership', 'Acme and Rabobank announced a partnership.', 'accepted', 'extracted', ?)").bind(now).run();
  await f.db.prepare("INSERT INTO ci_company_profile_scan_runs (id, company_id, trigger, status, company_updated_at, instruction_version, schema_version, scan_version, started_at) VALUES ('scan', 'acme', 'manual', 'completed', ?, 'i', 's', 'v', ?)").bind(now, now).run();
  for (const id of ["cand1", "cand2"]) {
    await f.db.prepare("INSERT INTO ci_company_knowledge_candidates (id, scan_id, company_id, topic, statement, confidence, rationale, evidence_references_json) VALUES (?, 'scan', 'acme', 'product', 'x', 80, 'r', '[]')").bind(id).run();
  }
  await f.db.prepare("INSERT INTO ci_company_knowledge_items (id, company_id, topic, statement, confidence, origin_scan_id, origin_candidate_id, created_at, updated_at) VALUES ('k1', 'acme', 'product', 'The flagship product is Atlas.', 80, 'scan', 'cand1', ?, ?)").bind(now, now).run();
  await f.db.prepare("INSERT INTO ci_company_knowledge_items (id, company_id, topic, statement, confidence, origin_scan_id, origin_candidate_id, created_at, updated_at, removed_at) VALUES ('k2', 'acme', 'product', 'The profile once listed Atlas.', 80, 'scan', 'cand2', ?, ?, ?)").bind(now, now, now).run();
  await f.db.prepare("INSERT INTO ci_company_partners (id, company_id, name, normalized_name, relationship, state, origin, created_at) VALUES ('p-rabo', 'acme', 'Rabobank', 'rabobank', 'customer', 'accepted', 'ai', ?), ('p-globex', 'acme', 'Globex', 'globex', 'partner', 'proposed', 'ai', ?)").bind(now, now).run();
}

const run = (f: Fixture, over: Partial<Parameters<typeof linkCompanyEntities>[1]> = {}) =>
  linkCompanyEntities(company, { entities: f.ci.entities, listProducts: async () => PRODUCTS, now: () => new Date(now), ...over });
const linkKeys = async (f: Fixture) => (await f.all<{ subject_type: string; subject_id: string; entity_kind: string; entity_name: string; origin: string }>(
  "SELECT subject_type, subject_id, entity_kind, entity_name, origin FROM ci_entity_links ORDER BY subject_type, subject_id, entity_kind, entity_name"))
  .map((row) => `${row.subject_type}:${row.subject_id}:${row.entity_kind}:${row.entity_name}:${row.origin}`);

test("statements are linked to products and accepted partners only; proposals, rejected signals and removed items are not", async () => {
  const f = await open();
  try {
    await seed(f);
    const result = await run(f);
    assert.deepEqual([result.subjects, result.products, result.partners, result.links], [4, 2, 1, 4]);
    assert.deepEqual(await linkKeys(f), [
      "event:e1:partner:Rabobank:rule",
      "knowledge_item:k1:product:Atlas:rule",
      "signal:s1:partner:Rabobank:rule",
      "signal:s1:product:Atlas:rule",
    ]);
    assert.deepEqual([...(await f.ci.entities.linkCounts("acme")).entries()].sort(), [["partner:p-rabo", 2], ["product:acme.com/products/atlas", 2]]);
  } finally { await f.mf.dispose(); }
});

test("running it again changes nothing; a person's link survives; a partner no longer accepted loses its links", async () => {
  const f = await open();
  try {
    await seed(f);
    await run(f);
    await f.db.prepare("INSERT INTO ci_entity_links (subject_type, subject_id, entity_kind, entity_id, entity_name, origin, created_at) VALUES ('signal','s2','product','by-hand','Hand linked','manual',?)").bind(now).run();
    const before = await linkKeys(f);
    await run(f);
    assert.deepEqual(await linkKeys(f), before, "the same input gives the same links");
    await f.db.prepare("UPDATE ci_company_partners SET state = 'rejected' WHERE id = 'p-rabo'").run();
    await run(f);
    assert.deepEqual(await linkKeys(f), ["knowledge_item:k1:product:Atlas:rule", "signal:s1:product:Atlas:rule", "signal:s2:product:Hand linked:manual"]);
    await run(f, { listProducts: async () => [] });
    assert.deepEqual(await linkKeys(f), ["signal:s2:product:Hand linked:manual"], "links to a product that left the list are removed");
  } finally { await f.mf.dispose(); }
});

test("a regulator has no products to link to, and many links are written in small batches", async () => {
  const f = await open();
  try {
    await seed(f);
    const regulator = await linkCompanyEntities({ ...company, category: "industry_governance" as never }, { entities: f.ci.entities, listProducts: async () => { throw new Error("must not be read"); }, now: () => new Date(now) });
    assert.deepEqual([regulator.products, regulator.links], [0, 2], "only its accepted partner is linked");
    for (let i = 0; i < 120; i += 1) {
      await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'acme', 'We saw Atlas and Rabobank again', ?, 1, 'accepted', ?)").bind(`bulk-${i}`, `bulk-${i}`, now).run();
    }
    const result = await run(f);
    assert.equal(result.links, 4 + 240);
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_entity_links"))[0].n, 244);
  } finally { await f.mf.dispose(); }
});

test("tracked regulations link every statement that names them, but not a regulator's own statements", async () => {
  const f = await open();
  try {
    await seed(f);
    await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES ('s-reg', 'acme', 'Acme supports CSRD and ESEF tagging.', 's-reg', 1, 'accepted', ?)").bind(now).run();
    const listRegulations = async () => [{ slug: "csrd", name: "CSRD" }];
    const result = await run(f, { listRegulations });
    assert.equal(result.regulations, 1);
    assert.ok((await linkKeys(f)).includes("signal:s-reg:regulation:CSRD:rule"));
    const regulator = await linkCompanyEntities({ ...company, category: "industry_governance" as never }, { entities: f.ci.entities, listProducts: async () => [], listRegulations, now: () => new Date(now) });
    assert.equal(regulator.regulations, 0);
    const again = await run(f, { listRegulations: async () => [] });
    assert.equal(again.regulations, 0);
    assert.equal((await linkKeys(f)).some((key) => key.includes(":regulation:")), false, "an untracked regulation stops linking");
  } finally { await f.mf.dispose(); }
});

test("a tracked format links the statements that name it, Inline XBRL counts as iXBRL, and the format points at the regulations named beside it", async () => {
  const f = await open();
  try {
    await seed(f);
    const add = (id: string, text: string) => f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'acme', ?, ?, 1, 'accepted', ?)").bind(id, text, id, now).run();
    await add("f1", "Acme tags reports in Inline XBRL for ESEF filing.");
    await add("f2", "Acme exports a PDF of every report.");
    const listRegulations = async () => [
      { slug: "ixbrl", name: "iXBRL", kind: "format" as const }, { slug: "esef", name: "ESEF", kind: "regulation" as const },
    ];
    const result = await run(f, { listRegulations });
    assert.deepEqual([result.regulations, result.formats], [1, 1]);
    const keys = await linkKeys(f);
    assert.ok(keys.includes("signal:f1:format:iXBRL:rule") && keys.includes("signal:f1:regulation:ESEF:rule"));
    assert.equal(keys.some((key) => key.startsWith("signal:f2:")), false, "an untracked format (PDF) is not linked");
    assert.deepEqual([...(await f.ci.entities.formatPointers()).entries()], [["ixbrl", [{ name: "ESEF", statements: 1 }]]]);
  } finally { await f.mf.dispose(); }
});

test("a tracked certification links the statements that name it, apart from regulations", async () => {
  const f = await open();
  try {
    await seed(f);
    await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES ('c1', 'acme', 'Acme holds ISO 27001 and SOC 2 Type II and supports CSRD.', 'c1', 1, 'accepted', ?)").bind(now).run();
    const result = await run(f, { listRegulations: async () => [{ slug: "iso-27001", name: "ISO 27001", kind: "certification" as const }, { slug: "csrd", name: "CSRD", kind: "regulation" as const }] });
    assert.deepEqual([result.regulations, result.certifications], [1, 1]);
    const keys = await linkKeys(f);
    assert.ok(keys.includes("signal:c1:certification:ISO 27001:rule") && keys.includes("signal:c1:regulation:CSRD:rule"));
    assert.equal(keys.some((key) => key.includes("SOC 2")), false, "an untracked certification is not linked");
  } finally { await f.mf.dispose(); }
});
