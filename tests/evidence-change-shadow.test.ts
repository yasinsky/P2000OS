import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { recordEvidenceChangeShadow } from "../lib/competitive-intelligence/page-change-shadow";

const now = "2026-11-16T10:00:00.000Z";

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

const ACADEMY = "The Reportl Academy offers a resources hub with guides, video tutorials, a user guide and a training plan.";
const PRICING = "Reportl plans start at $49 per month for up to five users.";

async function store(f: Fixture, id: string, version: number, previous: string | null, content: string) {
  const evidence = {
    id, companyId: "acme", sourceId: null, versionNumber: version, previousEvidenceId: previous, duplicateOfId: null,
    originalUrl: "https://acme.com/academy", canonicalUrl: "https://acme.com/academy", title: id, author: null, language: "en",
    mediaType: "text/html", publishedAt: null, retrievedAt: now, originalContent: content, normalizedContent: content,
    originalHash: `${id}-o`, normalizedHash: `${id}-n`, metadata: {},
  };
  await f.ci.insertEvidence(evidence);
  return evidence;
}

test("a new version is classified against the previous one: a proofread is cosmetic, a price is substantive", async () => {
  const f = await open();
  try {
    const v1 = await store(f, "v1", 1, null, `${ACADEMY}\n${PRICING}`);
    const v2 = await store(f, "v2", 2, "v1", `${ACADEMY.replace("offers a resources hub with", "is a resources hub offering")}\n${PRICING}`);
    const v3 = await store(f, "v3", 3, "v2", `${ACADEMY.replace("offers a resources hub with", "is a resources hub offering")}\n${PRICING.replace("$49", "$59")}`);
    assert.equal(await f.ci.recordEvidenceChangeShadow(v1), false, "a first version has nothing to compare with");
    assert.equal(await f.ci.recordEvidenceChangeShadow(v2), true);
    assert.equal(await f.ci.recordEvidenceChangeShadow(v3), true);
    assert.equal(await f.ci.recordEvidenceChangeShadow(v3), true, "re-recording replaces, not duplicates");
    const rows = await f.all<{ evidence_id: string; materiality: string; cosmetic_count: number; substantive_count: number }>(
      "SELECT evidence_id, materiality, cosmetic_count, substantive_count FROM ci_evidence_changes ORDER BY evidence_id");
    assert.deepEqual(rows, [
      { evidence_id: "v2", materiality: "cosmetic", cosmetic_count: 1, substantive_count: 0 },
      { evidence_id: "v3", materiality: "substantive", cosmetic_count: 0, substantive_count: 1 },
    ]);
  } finally { await f.mf.dispose(); }
});

test("the kill switch and a missing table leave ingestion untouched", async () => {
  const f = await open();
  try {
    await store(f, "v1", 1, null, ACADEMY);
    const v2 = await store(f, "v2", 2, "v1", `${ACADEMY} Now with live training.`);
    assert.equal(await recordEvidenceChangeShadow(f.db as unknown as D1Database, v2, now, { EVIDENCE_CHANGE_SHADOW: "off" }), false);
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_evidence_changes"))[0].n, 0);
    await f.db.prepare("DROP TABLE ci_evidence_changes").run();
    assert.equal(await recordEvidenceChangeShadow(f.db as unknown as D1Database, v2, now, { EVIDENCE_CHANGE_SHADOW: "on" }), false);
  } finally { await f.mf.dispose(); }
});
