import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { cleanTitle, contentKey, findDuplicate, isGenericName, markDuplicates, normalizeTitle, type DuplicateKey } from "../lib/dataset-files";
import { fallbackTitle, titleFiles, validateTitles } from "../lib/dataset-file-titles";
import { loadServerModule } from "./helpers/server-module";

const body = "Acme announced a new Pro plan today with usage based pricing for every team size and region worldwide.";
const md = (subject: string, from = "news@acme.example") => `# ${subject}\n\n**From:** ${from}  \n**Date:** 2026-10-05\n\n${body}`;
const key = (overrides: Partial<DuplicateKey> = {}): DuplicateKey => ({ id: "a", title: "Acme launches Pro plan", companyId: "acme", sender: "news@acme.example", date: "2026-10-05", key: contentKey(md("Acme launches Pro plan")), ...overrides });

test("exact duplicates share a message body even when the forwarded subject differs", () => {
  const match = findDuplicate(key({ id: "new", title: "Fwd: Something else", sender: null, date: null, key: contentKey(md("Fwd: Something else", "me@x.com")) }), [key()]);
  assert.equal(match?.kind, "exact");
  assert.equal(match?.id, "a");
});

test("near duplicates need the same subject, sender and date", () => {
  const base = { id: "new", companyId: "acme", key: "different body entirely" };
  assert.equal(findDuplicate({ ...base, title: "RE: acme launches pro plan", sender: "news@acme.example", date: "2026-10-05" }, [key()])?.kind, "near");
  assert.equal(findDuplicate({ ...base, title: "Acme launches Pro plan", sender: "other@acme.example", date: "2026-10-05" }, [key()]), null);
  assert.equal(findDuplicate({ ...base, title: "Acme launches Pro plan", sender: "news@acme.example", date: "2026-10-06" }, [key()]), null);
});

test("other companies never match, but a draft without a company matches anywhere", () => {
  const candidate = { title: "x", sender: null, date: null, key: key().key };
  assert.equal(findDuplicate({ ...candidate, companyId: "other" }, [key()]), null);
  assert.equal(findDuplicate({ ...candidate, companyId: null }, [key()])?.kind, "exact");
  assert.equal(findDuplicate({ ...candidate, companyId: null, key: "short" }, [key({ key: "short" })]), null);
});

test("in a list the newer copy is marked, never the original", () => {
  const original = key({ id: "old" });
  const copy = key({ id: "new" });
  const marked = markDuplicates([copy, original]);
  assert.equal([...marked.keys()].join(), "new");
  assert.equal(marked.get("new")?.id, "old");
});

test("titles are cleaned to four plain words and generic names are recognised", () => {
  assert.equal(cleanTitle('"Acme launches new Pro plan today."'), "Acme launches new Pro");
  assert.equal(cleanTitle(42), "");
  assert.equal(normalizeTitle("Fwd: RE:  Hello   World"), "hello world");
  assert.ok(isGenericName("captured-email.eml") && isGenericName("Forwarded email") && !isGenericName("Tangelo Pulse.eml"));
});

test("AI titles use the economy tier and keep only supplied keys", async () => {
  const requests: Record<string, unknown>[] = [];
  const router = { execute: async (request: Record<string, unknown>) => { requests.push(request); return { status: "completed", output: { titles: [{ key: "a", title: "Acme prices new plan." }] } }; } };
  const items = [{ key: "a", markdown: md("Acme launches Pro plan"), fallback: "Acme launches Pro plan" }, { key: "b", markdown: md("Other thing"), fallback: "Other thing" }];
  const result = await titleFiles(items, { router: router as never, id: () => "task" });
  assert.equal(requests[0].qualityTier, "economy");
  assert.equal(JSON.stringify(result.titles), JSON.stringify({ a: "Acme prices new plan", b: "Other thing" }));
  assert.equal(result.source, "ai");
  assert.equal(validateTitles({ titles: [{ key: "zzz", title: "x" }] }, new Set(["a"])), null);
});

test("titles fall back to the subject when AI is unavailable or invalid", async () => {
  const items = [{ key: "a", markdown: md("Acme launches Pro plan today everyone"), fallback: "Acme launches Pro plan today everyone" }];
  const failing = await titleFiles(items, { router: { execute: async () => { throw new Error("down"); } } as never });
  assert.equal(JSON.stringify(failing), JSON.stringify({ titles: { a: "Acme launches Pro plan" }, source: "fallback" }));
  const invalid = await titleFiles(items, { router: { execute: async () => ({ status: "completed", output: { titles: [{ key: "x", title: "no" }] } }) } as never });
  assert.equal(invalid.source, "fallback");
  assert.equal(fallbackTitle({ key: "k", markdown: "# Heading words here and more", fallback: "" }), "Heading words here and");
});

async function schema(db: D1Database) {
  for (const file of ["0000_glossy_juggernaut", "0002_ai_reasoning_router", "0004_competitive_intelligence", "0005_company_profile_enrichment", "0006_competitive_intelligence_reliability", "0014_organisation_categories_and_recognition", "0016_industry_governance_analysis", "0022_evidence_labels", "0023_evidence_archive", "0029_dossier_foundation", "0031_signals"]) {
    for (const sql of (await readFile(`drizzle/${file}.sql`, "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
}

test("archived evidence leaves every list, can be restored, and is only deleted from the archive", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    await schema(db);
    await db.prepare("INSERT INTO ci_companies (id, name, slug) VALUES ('c1', 'Acme', 'acme')").run();
    for (const id of ["e1", "e2"]) {
      await db.prepare(`INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json)
        VALUES (?, 'c1', ?, '2026-10-05T00:00:00Z', 'x', ?, ?, ?, '{}')`).bind(id, `Title ${id}`, `${md(id)}`, `h-${id}`, `n-${id}`).run();
    }
    await db.prepare("INSERT INTO ci_evidence_labels (evidence_id, label, created_at) VALUES ('e1', 'Pricing', 'now')").run();
    await db.prepare("INSERT INTO ci_processing_runs (id, evidence_id, status, pipeline_version, started_at) VALUES ('p1', 'e1', 'completed', 'v1', 'now')").run();
    await db.prepare("INSERT INTO ci_analyses (id, company_id, evidence_id, status, instruction_version, schema_version, analysis_version, generated_at) VALUES ('a1', 'c1', 'e1', 'completed', 'v', 'v', 'v', 'now')").run();
    await db.prepare(`INSERT INTO ci_insights (id, company_id, analysis_id, title, summary, strategic_importance, relevance, confidence, novelty, recency, evidence_quality, final_score, ranking_policy_version, rationale, generated_at)
      VALUES ('i1', 'c1', 'a1', 'Insight', 'S', 1, 1, 1, 1, 1, 1, 1, 'v', 'r', 'now')`).run();
    await db.prepare("INSERT INTO ci_insight_evidence (insight_id, evidence_id, excerpt, claim) VALUES ('i1', 'e1', 'x', 'c')").run();
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const repository = new D1CompetitiveIntelligenceRepository(db);

    assert.equal((await repository.listEvidence()).length, 2);
    assert.equal(await repository.archiveEvidence("e1", "2026-10-06T00:00:00Z"), true);
    assert.equal(await repository.archiveEvidence("e1", "2026-10-06T00:00:00Z"), false);
    assert.equal((await repository.listEvidence()).map((item) => item.id).join(), "e2");
    assert.equal((await repository.listEvidence({ archivedOnly: true })).map((item) => item.id).join(), "e1");
    assert.equal((await repository.listStatementSources()).map((item) => item.id).join(), "e2");
    assert.equal((await repository.listDuplicateKeys()).map((item) => item.id).join(), "e2");
    assert.equal((await repository.listDatasetFiles()).map((item) => item.id).join(), "e2");
    assert.equal((await repository.listDatasetFiles({ archived: true })).map((item) => item.id).join(), "e1");
    assert.equal((await repository.getEvidence("e1"))?.archivedAt, "2026-10-06T00:00:00Z");
    await assert.rejects(db.prepare("DELETE FROM ci_evidence WHERE id = 'e2'").run(), /immutable/, "evidence stays immutable outside the archive");
    await assert.rejects(db.prepare("UPDATE ci_evidence SET title = 'x' WHERE id = 'e1'").run(), /immutable/);

    assert.equal(await repository.deleteArchivedEvidence("e2"), false, "live evidence cannot be deleted");
    assert.equal(await repository.restoreEvidence("e1"), true);
    assert.equal((await repository.listEvidence()).length, 2);

    await repository.archiveEvidence("e1", "2026-10-07T00:00:00Z");
    assert.equal(await repository.deleteArchivedEvidence("e1"), true);
    assert.equal(await repository.getEvidence("e1"), null);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM ci_evidence_labels").first<{ n: number }>())?.n, 0);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM ci_processing_runs").first<{ n: number }>())?.n, 0);
    for (const table of ["ci_analyses", "ci_insights", "ci_insight_evidence"]) {
      assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n, 0, `${table} rows of the deleted file are removed`);
    }
    assert.equal((await repository.getEvidence("e2"))?.id, "e2");

    await repository.dismissImport("email-1", "now");
    assert.ok((await repository.listDismissedImportIds()).has("email-1"));
  } finally {
    await mf.dispose();
  }
});
