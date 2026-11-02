import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";

async function schema(db: D1Database) {
  for (const file of ["0000_glossy_juggernaut", "0002_ai_reasoning_router", "0004_competitive_intelligence", "0005_company_profile_enrichment", "0006_competitive_intelligence_reliability", "0014_organisation_categories_and_recognition", "0016_industry_governance_analysis", "0022_evidence_labels", "0023_evidence_archive", "0025_archive_state", "0029_dossier_foundation", "0032_dossiers", "0035_brief_readiness"]) {
    for (const sql of (await readFile(`drizzle/${file}.sql`, "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
}

test("the review lists the company's live briefs and dossiers, flagging those that cite affected evidence", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    await schema(db);
    await db.prepare("INSERT INTO ci_companies (id, name, slug) VALUES ('c1', 'Acme', 'acme'), ('c2', 'Other', 'other')").run();
    const evidence = (id: string, company: string, metadata: object) => db.prepare(`INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json)
      VALUES (?, ?, ?, '2026-10-05T00:00:00Z', 'x', 'x', ?, ?, ?)`).bind(id, company, id, `h-${id}`, `n-${id}`, JSON.stringify(metadata)).run();
    await evidence("e1", "c1", {});
    await evidence("e2", "c1", {});
    await evidence("rn1", "c1", { importKind: "release_notes_file", entryId: "entry-1", contentHash: "abc" });
    await evidence("rn-other", "c2", { importKind: "release_notes_file", entryId: "entry-1", contentHash: "zzz" });
    const brief = (id: string, company: string, version: number) => db.prepare(`INSERT INTO ci_briefs (id, company_id, title, content_markdown, version, status, analysis_version, instruction_version, schema_version, generated_at)
      VALUES (?, ?, ?, 'x', ?, 'active', 'v', 'v', 'v', '2026-10-06T00:00:00Z')`).bind(id, company, `Brief ${id}`, version).run();
    await brief("b1", "c1", 1); await brief("b2", "c1", 2); await brief("b-other", "c2", 1);
    await db.prepare("INSERT INTO ci_brief_evidence (brief_id, evidence_id) VALUES ('b1', 'e1')").run();
    await db.prepare(`INSERT INTO ci_dossiers (id, company_id, version, title, markdown, composed_at) VALUES ('d1', 'c1', 1, 'Acme dossier', 'x', '2026-10-07T00:00:00Z')`).run();
    await db.prepare("INSERT INTO ci_dossier_evidence (dossier_id, evidence_id, section_key, excerpt) VALUES ('d1', 'e2', 's', 'x')").run();
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const repository = new D1CompetitiveIntelligenceRepository(db);

    const impact = await repository.listImpactedOutputs("c1", ["e1"]);
    assert.equal(JSON.stringify(impact.map((item) => [item.id, item.cites])), JSON.stringify([["b2", false], ["b1", true], ["d1", false]]));
    assert.ok((await repository.listImpactedOutputs("c1", ["e2"])).find((item) => item.id === "d1")?.cites);
    assert.equal((await repository.listImpactedOutputs("c1", [])).some((item) => item.cites), false);

    assert.equal(JSON.stringify((await repository.listReleaseNoteEntries("c1")).map((row) => [row.id, row.hash, row.entryId])), JSON.stringify([["rn1", "abc", "entry-1"]]));
    assert.equal((await repository.listReleaseNoteEntries(null)).length, 2);
  } finally {
    await mf.dispose();
  }
});
