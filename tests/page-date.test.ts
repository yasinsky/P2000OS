import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { publicationDate } from "../lib/competitive-intelligence/page-date";
import { readPageDates } from "../lib/competitive-intelligence/page-structure";
import { backfillEvidenceDates, recordEvidenceDate } from "../lib/competitive-intelligence/evidence-dates";

const NOW = new Date("2026-11-25T10:00:00.000Z");
const page = (head: string, body = "<p>text</p>") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const ld = (value: object) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const dateOf = (html: string, url = "https://acme.com/news/launch") => publicationDate({ ...readPageDates(html, { url }), url }, NOW);

test("an article's own publication date is read from JSON-LD or article metadata, never its modification date", () => {
  assert.deepEqual(dateOf(page(ld({ "@type": "BlogPosting", datePublished: "2026-10-08T09:00:00Z", dateModified: "2026-11-04" }))), { date: "2026-10-08", source: "json_ld" });
  assert.deepEqual(dateOf(page('<meta property="og:type" content="article"><meta property="article:published_time" content="2026-09-01T00:00:00+00:00">')), { date: "2026-09-01", source: "meta" });
  assert.equal(dateOf(page(ld({ "@type": "Article", dateModified: "2026-11-04" }))), null, "only a modification date says nothing about publication");
});

test("pages that do not date one thing have no publication date", () => {
  const article = ld({ "@type": "Article", datePublished: "2026-10-08" });
  assert.equal(dateOf(page(ld({ "@type": "WebPage", datePublished: "2026-10-08" }))), null, "a plain page is not an article");
  assert.equal(dateOf(page(article), "https://acme.com/en/news/"), null, "a section index lists articles");
  assert.equal(dateOf(page(ld({ "@type": "Article", datePublished: "2026-12-30" }))), null, "not in the future");
  assert.equal(dateOf(page(`${ld({ "@type": "Article", datePublished: "2026-10-08" })}${ld({ "@type": "Article", datePublished: "2026-09-01" })}`)), null, "two different days disagree");
  assert.equal(dateOf(page(article, "<p>Posted 3 March 2026</p>").replace("2026-10-08", "2026-10")), null, "a month is not a day");
  assert.equal(dateOf(page("", "<p>Posted 3 March 2026</p>")), null, "a date in the text is not metadata");
});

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
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(NOW.toISOString(), NOW.toISOString()).run();
  return { mf, db: db as unknown as D1Database, ci: new D1CompetitiveIntelligenceRepository(db as unknown as D1Database) };
}

test("a captured page's date is stored beside the evidence, backfilled for older pages, and used when the evidence has none", async () => {
  const f = await open();
  try {
    const at = NOW.toISOString();
    const addEvidence = (id: string, url: string, html: string) => f.db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, retrieved_at, media_type, original_content, normalized_content, original_hash, normalized_hash)
      VALUES (?, 'acme', 1, ?, ?, ?, ?, 'text/html', ?, 'x', ?, ?)`).bind(id, url, url, id, at, html, `${id}-o`, `${id}-n`).run();
    const article = page(ld({ "@type": "Article", datePublished: "2026-10-08" }));
    await addEvidence("e1", "https://acme.com/news/launch", article);
    await addEvidence("e2", "https://acme.com/news/other", article.replace("2026-10-08", "2026-09-02"));
    await addEvidence("e3", "https://acme.com/about", page("<title>About</title>"));
    assert.equal(await recordEvidenceDate(f.db, { id: "e1", canonicalUrl: "https://acme.com/news/launch", originalUrl: null, mediaType: "text/html", originalContent: article }, NOW), true);
    const first = await backfillEvidenceDates(f.db, { now: NOW });
    assert.deepEqual([first.examined, first.dated, first.done], [2, 1, true], "the page already checked is skipped");
    const rows = (await f.db.prepare("SELECT evidence_id AS id, published_on AS day, source FROM ci_evidence_dates ORDER BY evidence_id").all<{ id: string; day: string | null; source: string | null }>()).results;
    assert.deepEqual(rows.map((row) => [row.id, row.day, row.source]), [["e1", "2026-10-08", "json_ld"], ["e2", "2026-09-02", "json_ld"], ["e3", null, null]]);
    assert.equal((await backfillEvidenceDates(f.db, { now: NOW })).examined, 0, "a checked page is not read again");

    for (const [id, evidenceId] of [["s1", "e1"], ["s3", "e3"]]) {
      await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'acme', ?, ?, 1, 'accepted', ?)").bind(id, id, id, at).run();
      await f.db.prepare("INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, is_occurrence, created_at) VALUES (?, ?, ?, 'x', 0, ?)").bind(id, evidenceId, `${evidenceId}:s`, at).run();
      await f.db.prepare("INSERT INTO ci_signal_relations (signal_id, relation_type, value) VALUES (?, 'taxonomy_term', 'ESG')").bind(id).run();
    }
    const peers = (await f.ci.signals.listTopicPeers(["ESG"])).sort((a, b) => a.signalId.localeCompare(b.signalId));
    assert.deepEqual(peers.map((row) => [row.signalId, row.publishedAt]), [["s1", "2026-10-08"], ["s3", null]]);
    assert.deepEqual((await f.ci.signals.listTopicDates(["acme"])).map((row) => [row.topic, row.publishedAt]), [["ESG", "2026-10-08"]]);
  } finally { await f.mf.dispose(); }
});
