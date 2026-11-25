import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { recordGeoShadow } from "../lib/competitive-intelligence/geo-shadow";

const now = "2026-11-25T10:00:00.000Z";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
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

const german = "Das ist der neue Bericht und die Regeln für das Unternehmen, die nicht mit dem Recht ist. Jetzt verfügbar in Deutschland. Preis 49 € pro Monat und Nutzer.";

function evidence(id: string, over: Record<string, unknown> = {}) {
  return {
    id, companyId: "acme", sourceId: null, versionNumber: 1, previousEvidenceId: null, duplicateOfId: null,
    originalUrl: "https://acme.com/de-de/news", canonicalUrl: "https://acme.com/de-de/news", title: id, author: null, language: null,
    mediaType: "text/html", publishedAt: null, retrievedAt: now, originalContent: german, normalizedContent: german,
    originalHash: `${id}-o`, normalizedHash: `${id}-n`, metadata: {}, ...over,
  };
}

test("ingest records language and affinities; company markets are only a weak prior", async () => {
  const f = await open();
  try {
    await f.db.prepare("INSERT INTO ci_company_markets (company_id, market_id, role, origin, created_at) VALUES ('acme','us','hq','manual',?)").bind(now).run();
    const e = evidence("e1");
    await f.ci.insertEvidence(e);
    assert.equal(await f.ci.recordGeoShadow(e), true);
    const lang = await f.all<{ language: string; source: string }>("SELECT language, source FROM ci_evidence_language WHERE evidence_id = 'e1'");
    assert.deepEqual(lang, [{ language: "de", source: "detected" }]);
    const rows = await f.all<{ market_id: string; cue: string; relation: string; strength: string }>("SELECT market_id, cue, relation, strength FROM ci_geo_affinities WHERE subject_id = 'e1' ORDER BY cue, market_id");
    const cues = rows.map((r) => `${r.market_id}:${r.cue}:${r.relation}:${r.strength}`);
    assert.ok(cues.includes("de:locale_path:targets:strong"), JSON.stringify(cues));
    assert.ok(!cues.some((c) => c.includes("explicit_statement")), "statement phrases are English-only; other languages rely on locale, currency and the AI relation");
    assert.ok(cues.includes("eu:currency:targets:moderate"));
    assert.ok(cues.includes("us:company_prior:operates_in:weak"));
  } finally {
    await f.mf.dispose();
  }
});

test("the kill switch and a missing table both leave ingestion untouched", async () => {
  const f = await open();
  try {
    const e = evidence("e2");
    assert.equal(await recordGeoShadow(f.db as unknown as D1Database, e, now, { GEO_LAYER: "off" }), false);
    assert.equal((await f.all("SELECT 1 FROM ci_geo_affinities")).length, 0);
    await f.db.prepare("DROP TABLE ci_geo_affinities").run();
    assert.equal(await recordGeoShadow(f.db as unknown as D1Database, e, now), false);
  } finally {
    await f.mf.dispose();
  }
});

test("non-English excerpts get an English translation linked to the insight and its evidence", async () => {
  const f = await open();
  try {
    const e = evidence("e3");
    await f.ci.insertEvidence(e);
    await f.db.prepare(`INSERT INTO ci_analyses (id, evidence_id, company_id, version, status, output_json, instruction_version, schema_version, analysis_version, generated_at) VALUES ('a1','e3','acme',1,'completed','{}','1','1','1',?)`).bind(now).run();
    await f.ci.insertInsight({
      id: "i1", companyId: "acme", analysisId: "a1", title: "t", summary: "s", facts: [], observations: [], assumptions: [], implications: [], risks: [],
      opportunities: [], recommendedActions: [], strategicImportance: 50, relevance: 50, confidence: 50, novelty: 50, recency: 50, evidenceQuality: 50,
      feedbackScore: 50, finalScore: 50, rankingPolicyVersion: "1.1.0", categories: [], rationale: "r", generatedAt: now, detectedLanguage: "German",
      evidence: [{ evidenceId: "e3", excerpt: "Jetzt verfügbar in Deutschland.", excerptEn: "Now available in Germany.", claim: "launch" }],
    });
    const rows = await f.all<{ source_language: string; text_en: string }>("SELECT source_language, text_en FROM ci_translations WHERE subject_id = 'i1|e3'");
    assert.deepEqual(rows, [{ source_language: "de", text_en: "Now available in Germany." }]);
    const kept = await f.all<{ excerpt: string }>("SELECT excerpt FROM ci_insight_evidence WHERE insight_id = 'i1'");
    assert.equal(kept[0].excerpt, "Jetzt verfügbar in Deutschland.", "the original stays verbatim");
  } finally {
    await f.mf.dispose();
  }
});
