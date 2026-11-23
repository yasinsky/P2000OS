import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { companyCadence, type PublishingRow } from "../lib/competitive-intelligence/company-cadence";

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

const NOW = new Date("2026-11-23T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10);
const weekly = (section: string, count: number, endDaysAgo: number, checkedAt: string | null): PublishingRow[] =>
  Array.from({ length: count }, (_, i) => ({ section, item: `${section}-${i}`, date: daysAgo(endDaysAgo + (count - 1 - i) * 7), checkedAt }));
const CHECKED = "2026-11-22T05:00:00Z";

test("one quiet place is not a quiet company while another keeps publishing", () => {
  const result = companyCadence([...weekly("https://acme.com/news", 10, 60, CHECKED), ...weekly("https://acme.com/blog", 10, 2, CHECKED)], NOW);
  assert.equal(result.sections.find((s) => s.section.endsWith("/news"))!.cadence.status, "silent");
  assert.equal(result.sections.find((s) => s.section.endsWith("/blog"))!.cadence.status, "regular");
  assert.equal(result.company.status, "regular");
  assert.equal(result.company.daysSinceLast, 2);
});

test("the company is quiet only when every active place was looked at since its last item", () => {
  const allQuiet = companyCadence([...weekly("https://acme.com/news", 10, 60, CHECKED), ...weekly("https://acme.com/blog", 10, 55, CHECKED)], NOW);
  assert.equal(allQuiet.company.status, "silent");
  const oneUnchecked = companyCadence([...weekly("https://acme.com/news", 10, 60, CHECKED), ...weekly("https://acme.com/blog", 10, 55, null)], NOW);
  assert.equal(oneUnchecked.company.status, "regular", "a place never looked at limits what can be said");
  assert.equal(oneUnchecked.sections.find((s) => s.section.endsWith("/blog"))!.cadence.status, "regular", "and is never called quiet on its own either");
  const staleLook = companyCadence([...weekly("https://acme.com/news", 10, 60, CHECKED), ...weekly("https://acme.com/blog", 10, 55, "2026-09-30T05:00:00Z")], NOW);
  assert.equal(staleLook.company.status, "regular", "the oldest look decides");
});

test("an item listed on a page re-fetched many times counts once; sections sort by how much they hold", () => {
  const rows: PublishingRow[] = [
    ...weekly("https://acme.com/news", 5, 3, CHECKED), ...weekly("https://acme.com/news", 5, 3, CHECKED),
    ...weekly("https://acme.com/blog", 4, 10, CHECKED),
  ];
  const result = companyCadence(rows, NOW);
  assert.equal(result.sections[0].section, "https://acme.com/news");
  assert.equal(result.sections[0].items, 5);
  assert.equal(companyCadence([], NOW).company.status, "insufficient");
});

test("the read joins listing items and dated evidence to each place's last check", async () => {
  const f = await open();
  try {
    await f.db.prepare("INSERT INTO ci_sources (id, company_id, label, url, canonical_url) VALUES ('s1', 'acme', 'News', 'https://acme.com/news', 'https://acme.com/news')").run();
    await f.db.prepare("INSERT INTO ci_source_checks (id, source_id, status, requested_url, checked_at, duration_ms) VALUES ('c1', 's1', 'unchanged', 'https://acme.com/news', '2026-11-20T05:00:00Z', 5), ('c2', 's1', 'unchanged', 'https://acme.com/news', '2026-11-22T05:00:00Z', 5), ('c3', 's1', 'failed', 'https://acme.com/news', '2026-11-23T05:00:00Z', 5)").run();
    const evidence = (id: string, url: string, published: string | null, sourceId: string | null) =>
      f.db.prepare(`INSERT INTO ci_evidence (id, company_id, source_id, original_url, canonical_url, title, published_at, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
        VALUES (?, 'acme', ?, ?, ?, ?, ?, '2026-11-01T00:00:00Z', 'x', 'x', ?, ?)`).bind(id, sourceId, url, url, id, published, `${id}-o`, `${id}-n`).run();
    await evidence("e1", "https://acme.com/news", "2026-10-01T09:00:00Z", "s1");
    await evidence("e2", "https://acme.com/post-2", "2026-10-15", null);
    await evidence("e3", "https://acme.com/undated", null, null);
    const rows = await f.ci.listPublishingRows("acme");
    const byItem = Object.fromEntries(rows.map((r) => [r.item, r]));
    assert.deepEqual(rows.map((r) => r.item).sort(), ["e1", "e2"], "undated evidence is not a publication");
    assert.deepEqual([byItem.e1.section, byItem.e1.date, byItem.e1.checkedAt], ["https://acme.com/news", "2026-10-01", "2026-11-22T05:00:00Z"], "latest successful check, not the failed one");
    assert.deepEqual([byItem.e2.section, byItem.e2.checkedAt], ["https://acme.com/post-2", null]);
  } finally { await f.mf.dispose(); }
});
