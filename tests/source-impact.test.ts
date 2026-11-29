import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { impactLabel, sourceImpact } from "../lib/competitive-intelligence/source-impact";

test("a held source reports what it already contributed, and nothing from other sources", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    const run = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).run();
    await run("INSERT INTO ci_companies (id, name, slug) VALUES ('co', 'Tangelo', 'tangelo')");
    for (const id of ["held", "other"]) await run("INSERT INTO ci_sources (id, company_id, label, url, canonical_url) VALUES (?, 'co', ?, ?, ?)", id, id, `https://x.test/${id}`, `https://x.test/${id}`);
    const evidence = (id: string, source: string, version = 1) => run(`INSERT INTO ci_evidence (id, company_id, source_id, version_number, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES (?, 'co', ?, ?, 't', '2026-10-01', 'c', 'text', ?, ?)`, id, source, version, `h${id}`, `n${id}`);
    await evidence("e1", "held"); await evidence("e2", "held", 2); await evidence("e3", "other");
    const signal = async (id: string, state: string, ev: string) => {
      await run("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'co', ?, ?, 1, ?, '2026-10-01')", id, id, id, state);
      await run("INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, created_at) VALUES (?, ?, 's', 'x', '2026-10-01')", id, ev);
    };
    await signal("s1", "accepted", "e1"); await signal("s2", "rejected", "e2"); await signal("s3", "accepted", "e3");
    await run("INSERT INTO ci_events (id, company_id, event_date, event_type, description, state, origin, created_at) VALUES ('v1', 'co', '2026-10-01', 'other', 'd', 'proposed', 'extracted', '2026-10-01')");
    await run("INSERT INTO ci_event_evidence (event_id, evidence_id, excerpt, created_at) VALUES ('v1', 'e2', 'x', '2026-10-01')");

    const impact = await sourceImpact(db as unknown as D1Database, "held");
    assert.deepEqual(impact, { evidence: 2, signals: 1, events: 1 });
    assert.equal(impactLabel(impact), "Already collected: 2 evidence items, 1 signal, 1 event.");
    assert.equal(impactLabel({ evidence: 0, signals: 0, events: 0 }), "Nothing collected from it yet.");
  } finally {
    await mf.dispose();
  }
});
