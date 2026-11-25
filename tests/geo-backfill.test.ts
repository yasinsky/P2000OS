import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { backfillGeo, pendingGeoCount } from "../lib/competitive-intelligence/geo-backfill";

const now = "2026-11-25T10:00:00.000Z";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
    "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
  );
  const ci = new D1CompetitiveIntelligenceRepository(db);
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(now, now).run();
  const all = async <T,>(sql: string, ...params: unknown[]): Promise<T[]> => (await db.prepare(sql).bind(...params).all<T>()).results as T[];
  return { mf, db, ci, all };
}

async function evidence(f: Awaited<ReturnType<typeof open>>, id: string, url: string, content: string) {
  await f.ci.insertEvidence({
    id, companyId: "acme", sourceId: null, versionNumber: 1, previousEvidenceId: null, duplicateOfId: null, originalUrl: url, canonicalUrl: url,
    title: id, author: null, language: "en", mediaType: "text/html", publishedAt: null, retrievedAt: now, originalContent: content,
    normalizedContent: content, originalHash: `${id}-o`, normalizedHash: `${id}-n`, metadata: {},
  });
}

test("backfill walks evidence in batches, skips finished work, and inherits into signals", async () => {
  const f = await open();
  try {
    await evidence(f, "e1", "https://acme.com/de-de/news", "Now available in Germany.");
    await evidence(f, "e2", "https://acme.com/blog", "Nothing regional here at all.");
    await evidence(f, "e3", "https://acme.co.uk/news", "Our organisation values colour.");
    assert.equal(await pendingGeoCount(f.db, "evidence"), 3);

    const dry = await backfillGeo(f.db, { subject: "evidence", dryRun: true });
    assert.deepEqual([dry.examined, dry.recorded], [3, 0]);
    assert.equal((await f.all("SELECT 1 FROM ci_geo_affinities")).length, 0, "a dry run writes nothing");

    const first = await backfillGeo(f.db, { subject: "evidence", limit: 2 });
    assert.deepEqual([first.examined, first.recorded, first.done, first.pending], [2, 2, false, 3]);
    const second = await backfillGeo(f.db, { subject: "evidence", limit: 2, cursor: first.nextCursor });
    assert.deepEqual([second.examined, second.done], [1, true]);
    assert.equal(await pendingGeoCount(f.db, "evidence"), 0, "e2 had no cue but is still marked processed");
    const again = await backfillGeo(f.db, { subject: "evidence" });
    assert.deepEqual([again.examined, again.done], [0, true]);

    const markets = await f.all<{ subject_id: string; market_id: string; cue: string }>("SELECT subject_id, market_id, cue FROM ci_geo_affinities WHERE cue IN ('locale_path','tld') ORDER BY subject_id");
    assert.deepEqual(markets.map((m) => `${m.subject_id}:${m.market_id}:${m.cue}`), ["e1:de:locale_path", "e3:gb:tld"]);

    const sig = (id: string) => f.db.prepare(`INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, rationale, state, operation_id, scan_id, extraction_version, created_at)
      VALUES (?, 'acme', 'Launch for banks', 'launch for banks', 2, 80, 'r', 'accepted', NULL, NULL, '1.0.0', ?)`).bind(id, now).run();
    await sig("s1");
    await f.db.prepare("INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, claim, is_occurrence, created_at) VALUES ('s1','e1','sp','Now available in Germany.','c',0,?)").bind(now).run();
    await f.db.prepare("INSERT INTO ci_signal_relations (signal_id, relation_type, value, ref_id) VALUES ('s1','geography','Berlin',NULL)").run();
    const s = await backfillGeo(f.db, { subject: "signal" });
    assert.deepEqual([s.examined, s.recorded, s.done], [1, 1, true]);
    const rows = await f.all<{ market_id: string; relation: string; cue: string }>("SELECT market_id, relation, cue FROM ci_geo_affinities WHERE subject_type = 'signal' AND subject_id = 's1' ORDER BY cue, market_id");
    const keys = rows.map((r) => `${r.market_id}:${r.relation}:${r.cue}`);
    assert.ok(keys.includes("de:targets:locale_path"), "inherited from the evidence page");
    assert.ok(keys.includes("de:targets:explicit_statement"), "from the cited excerpt");
    assert.equal(await pendingGeoCount(f.db, "signal"), 0);
  } finally {
    await f.mf.dispose();
  }
});

test("backfill does nothing without the tables or with the kill switch", async () => {
  const f = await open();
  try {
    await evidence(f, "e1", "https://acme.com/de-de/news", "Now available in Germany.");
    const off = await backfillGeo(f.db, { subject: "evidence", env: { GEO_LAYER: "off" } });
    assert.deepEqual([off.available, off.examined], [false, 0]);
    await f.db.prepare("DROP TABLE ci_geo_processed").run();
    assert.equal((await backfillGeo(f.db, { subject: "evidence" })).available, false);
    assert.equal(await pendingGeoCount(f.db, "evidence"), null);
  } finally {
    await f.mf.dispose();
  }
});
