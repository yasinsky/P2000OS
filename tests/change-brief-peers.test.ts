import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";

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


test("listTopicPeers returns each accepted signal with its publication, first capture and time phrases", async () => {
  const f = await open();
  try {
    await f.db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES ('beta', 'Beta', 'beta', 'competitor', 'https://beta.com/', '[]', '[]', ?, ?)`).bind(now, now).run();
    const evidence = async (id: string, company: string, published: string | null) => f.db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, retrieved_at, published_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'x', 'x', ?, ?)`).bind(id, company, `https://${company}.com/${id}`, `https://${company}.com/${id}`, id, now, published, `${id}-o`, `${id}-n`).run();
    const signal = async (id: string, company: string, state: string, topic: string, evidenceId: string) => {
      await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)").bind(id, company, id, id, state, now).run();
      await f.db.prepare("INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, is_occurrence, created_at) VALUES (?, ?, ?, 'x', 0, ?)").bind(id, evidenceId, `${evidenceId}:s`, now).run();
      await f.db.prepare("INSERT INTO ci_signal_relations (signal_id, relation_type, value) VALUES (?, 'taxonomy_term', ?)").bind(id, topic).run();
    };
    await evidence("e1", "acme", "2026-03-10"); await evidence("e2", "acme", "2026-02-01"); await evidence("e3", "beta", "2026-03-01");
    await signal("s1", "acme", "accepted", "ESG", "e1"); await signal("s2", "acme", "edited", "ESG", "e2");
    await signal("s3", "beta", "accepted", "ESG", "e3"); await signal("s4", "beta", "proposed", "ESG", "e3"); await signal("s5", "beta", "accepted", "Other", "e3");
    await f.db.prepare("INSERT INTO ci_signal_relations (signal_id, relation_type, value) VALUES ('s1', 'time_context', '15 October 2026')").run();
    const rows = (await f.ci.signals.listTopicPeers(["ESG"])).sort((a, b) => a.signalId.localeCompare(b.signalId));
    assert.deepEqual(rows.map((row) => [row.signalId, row.companyId, row.publishedAt, row.timePhrases]), [
      ["s1", "acme", "2026-03-10", ["15 October 2026"]], ["s2", "acme", "2026-02-01", []], ["s3", "beta", "2026-03-01", []],
    ]);
    assert.ok(rows.every((row) => row.firstSeenAt));
    assert.deepEqual(await f.ci.signals.listTopicPeers([]), []);
  } finally { await f.mf.dispose(); }
});

test("listRegulationPeers returns signals linked to a tracked regulation, whatever their topic", async () => {
  const f = await open();
  try {
    await f.db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES ('beta', 'Beta', 'beta', 'competitor', 'https://beta.com/', '[]', '[]', ?, ?)`).bind(now, now).run();
    const signal = async (id: string, company: string, state: string) => f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)").bind(id, company, id, id, state, now).run();
    const link = async (id: string, kind: string, name: string) => f.db.prepare("INSERT INTO ci_entity_links (subject_type, subject_id, entity_kind, entity_id, entity_name, origin, created_at) VALUES ('signal', ?, ?, ?, ?, 'rule', ?)").bind(id, kind, name.toLowerCase(), name, now).run();
    await signal("a", "acme", "accepted"); await signal("b", "beta", "edited"); await signal("c", "beta", "proposed"); await signal("d", "beta", "accepted");
    await link("a", "regulation", "CSRD"); await link("b", "regulation", "CSRD"); await link("c", "regulation", "CSRD"); await link("d", "product", "CSRD");
    const rows = await f.ci.signals.listRegulationPeers(["CSRD"]);
    assert.deepEqual(rows.map((row) => [row.topic, row.signalId]).sort(), [["CSRD", "a"], ["CSRD", "b"]]);
    assert.deepEqual(await f.ci.signals.listRegulationPeers([]), []);
  } finally { await f.mf.dispose(); }
});


test("listAcceptedStatements reads more than a hundred signals, which listSignals cannot bind in one query", async () => {
  const f = await open();
  try {
    for (let i = 0; i < 150; i += 1) {
      await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'acme', ?, ?, 1, ?, ?)").bind(`x${i}`, `Statement ${i}`, `x${i}`, i % 10 === 0 ? "rejected" : "accepted", now).run();
    }
    const rows = await f.ci.signals.listAcceptedStatements();
    assert.equal(rows.length, 135);
    assert.equal(rows[0].companyName, "Acme");
  } finally { await f.mf.dispose(); }
});

test("signals paginate: every matching signal is reachable, counted before the page, and a refined id page keeps order", async () => {
  const f = await open();
  try {
    for (let i = 0; i < 150; i += 1) {
      await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'acme', ?, ?, 1, 'accepted', ?)").bind(`p${String(i).padStart(3, "0")}`, `Paged ${i}`, `paged ${i}`, `2026-09-01T00:00:${String(i % 60).padStart(2, "0")}Z`).run();
    }
    await f.db.prepare("INSERT INTO ci_signal_relations (signal_id, relation_type, value) VALUES ('p001', 'role', 'CFO')").run().catch(() => undefined);
    assert.equal(await f.ci.signals.countSignals({}), 150);
    const seen = new Set<string>();
    for (const offset of [0, 50, 100, 150]) {
      const page = await f.ci.signals.listSignals({ limit: 50, offset });
      assert.ok(page.length <= 50);
      for (const signal of page) seen.add(signal.id);
    }
    assert.equal(seen.size, 150);
    const refs = await f.ci.signals.listSignalRefs({}, 1000);
    assert.equal(refs.length, 150);
    const chosen = refs.slice(60, 70).map((ref) => ref.id);
    const byIds = await f.ci.signals.listSignals({ ids: chosen, limit: 50 });
    assert.deepEqual(byIds.map((signal) => signal.id), chosen);
    assert.equal((await f.ci.signals.listSignalRefs({}, 20)).length, 20);
  } finally { await f.mf.dispose(); }
});
