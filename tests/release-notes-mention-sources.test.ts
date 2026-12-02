import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { listMentionDocuments } from "../lib/competitive-intelligence/company-products";

async function openDb() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  return { mf, db };
}

test("a captured page of a monitored release-notes source feeds the product mentions; other pages do not", async () => {
  const { mf, db } = await openDb();
  try {
    const run = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).run();
    await run("INSERT INTO ci_companies (id, name, slug) VALUES ('co', 'Acme', 'acme')");
    for (const [id, type] of [["s-rn", "release_notes"], ["s-news", "news"]]) {
      await run("INSERT INTO ci_sources (id, company_id, source_type, label, url, canonical_url) VALUES (?, 'co', ?, ?, ?, ?)", id, type, id, `https://acme.com/${id}`, `https://acme.com/${id}`);
    }
    for (const [id, source] of [["e-rn", "s-rn"], ["e-news", "s-news"]]) {
      await run(`INSERT INTO ci_evidence (id, company_id, source_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json)
        VALUES (?, 'co', ?, ?, '2026-10-01', 'c', '## Preflight enhancements\n\nBetter checks.', ?, ?, '{"type":"web"}')`, id, source, `Page ${id}`, `h${id}`, `n${id}`);
    }
    const documents = await listMentionDocuments(db as unknown as D1Database, "co");
    assert.deepEqual(documents.map((item) => [item.id, item.source]), [["e-rn", "release_notes"]]);
  } finally { await mf.dispose(); }
});
