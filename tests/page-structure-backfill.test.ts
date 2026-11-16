import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { backfillPageStructures, pendingPageStructureCount } from "../lib/competitive-intelligence/page-structure-backfill";

const now = "2026-11-16T10:00:00.000Z";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(now, now).run();
  const count = async (table: string) => Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n);
  return { mf, db, count };
}

const page = (n: number) => `<!doctype html><html><head><title>Page ${n}</title></head><body><main><h1>Page ${n}</h1><p>Body paragraph for page number ${n} with some words.</p></main></body></html>`;

async function addEvidence(db: D1Database, id: string, content: string, mediaType = "text/html; charset=utf-8") {
  await db.prepare(`INSERT INTO ci_evidence (id, company_id, original_url, canonical_url, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
    VALUES (?, 'acme', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, `https://acme.com/${id}`, `https://acme.com/${id}`, id, mediaType, now, content, content, `${id}-o`, `${id}-n`).run();
}

async function seed(db: D1Database) {
  for (const n of [1, 2, 3]) await addEvidence(db, `e${n}`, page(n));
  await addEvidence(db, "e4", "Plain extracted PDF text with no markup.", "text/plain; charset=utf-8");
  await addEvidence(db, "e5", "", "text/html");
  await addEvidence(db, "e6", page(6), "text/plain; charset=utf-8");
}

test("backfill walks HTML evidence in batches, skips non-HTML and empty rows, and is idempotent", async () => {
  const f = await open();
  try {
    await seed(f.db);
    assert.equal(await pendingPageStructureCount(f.db), 4, "e1, e2, e3 and the html-looking text/plain e6");
    const first = await backfillPageStructures(f.db, { limit: 2 });
    assert.equal(first.available, true);
    assert.equal(first.recorded, 2);
    assert.equal(first.done, false);
    assert.equal(first.nextCursor, "e2");
    const second = await backfillPageStructures(f.db, { limit: 2, cursor: first.nextCursor });
    assert.equal(second.recorded, 2);
    assert.equal(second.done, true, "a batch shorter than the limit or with nothing left ends the run");
    assert.equal(await f.count("ci_page_structures"), 4);
    assert.equal(await pendingPageStructureCount(f.db), 0);
    const again = await backfillPageStructures(f.db, { limit: 5 });
    assert.deepEqual([again.examined, again.recorded, again.done], [0, 0, true]);
    assert.equal(await f.count("ci_page_structures"), 4);
  } finally { await f.mf.dispose(); }
});

test("dry run parses and counts without writing; ci_evidence is never changed", async () => {
  const f = await open();
  try {
    await seed(f.db);
    const before = await f.db.prepare("SELECT COUNT(*) AS n, MIN(original_hash) AS h FROM ci_evidence").first();
    const dry = await backfillPageStructures(f.db, { limit: 25, dryRun: true });
    assert.equal(dry.recorded, 4);
    assert.equal(await f.count("ci_page_structures"), 0);
    assert.equal(await f.count("ci_page_blocks"), 0);
    assert.deepEqual(await f.db.prepare("SELECT COUNT(*) AS n, MIN(original_hash) AS h FROM ci_evidence").first(), before);
  } finally { await f.mf.dispose(); }
});

test("a page that cannot be recorded is reported and does not stop the batch", async () => {
  const f = await open();
  try {
    await seed(f.db);
    // A block with no readable text yields no blocks: counted as empty, not failed.
    await addEvidence(f.db, "e7", "<html><body><script>var a=1</script></body></html>");
    const result = await backfillPageStructures(f.db, { limit: 25 });
    assert.equal(result.recorded, 4);
    assert.equal(result.empty, 1);
    assert.deepEqual(result.failed, []);
  } finally { await f.mf.dispose(); }
});

test("without migration 0047 or with the kill switch on, the backfill touches nothing", async () => {
  const f = await open();
  try {
    await seed(f.db);
    const off = await backfillPageStructures(f.db, { env: { PAGE_STRUCTURE_SHADOW: "off" } });
    assert.deepEqual([off.available, off.examined], [false, 0]);
    for (const table of ["ci_page_links", "ci_page_items", "ci_page_blocks", "ci_page_structures"]) await f.db.prepare(`DROP TABLE ${table}`).run();
    const missing = await backfillPageStructures(f.db);
    assert.deepEqual([missing.available, missing.examined], [false, 0]);
    assert.equal(await pendingPageStructureCount(f.db), null);
  } finally { await f.mf.dispose(); }
});
