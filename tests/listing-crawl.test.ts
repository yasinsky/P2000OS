import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import { comparableUrl, selectListingItems, type ListingItem } from "../lib/competitive-intelligence/listing-crawl";

const now = new Date("2026-11-17T10:00:00.000Z");
const item = (path: string, dateIso: string | null = null, precision: "day" | "month" | null = dateIso ? "day" : null, title = path): ListingItem => ({ title, url: path.startsWith("http") ? path : `https://acme.com${path}`, dateIso, datePrecision: precision });

test("comparableUrl folds trailing slash, fragment, tracking parameters and www", () => {
  assert.equal(comparableUrl("https://www.acme.com/blog/a/?utm_source=x#top"), "https://acme.com/blog/a");
  assert.equal(comparableUrl("https://acme.com/blog/a?page=2"), "https://acme.com/blog/a?page=2");
  assert.equal(comparableUrl("mailto:a@b.c"), null);
});

test("selectListingItems keeps unseen in-section items, newest first, with honest dates", () => {
  const out = selectListingItems([
    item("/blog/old", "2026-01-05"),
    item("/blog/new", "2026-10-30"),
    item("/blog/month-only", "2026-09", "month"),
    item("/blog/undated"),
    item("/blog/stored/", "2026-10-01"),
    item("/blog/new/", "2026-10-30"),
    item("/pricing", "2026-10-01"),
    item("https://other.com/blog/x", "2026-10-01"),
    item("/blog"),
    item("/blog/ancient", "2022-01-01"),
    item("/blog/future", "2027-05-01"),
    { title: "no link", url: null, dateIso: null, datePrecision: null },
  ], { listingUrl: "https://acme.com/blog", storedUrls: ["https://acme.com/blog/stored"], now });
  assert.deepEqual(out.pages.map((page) => page.url), [
    "https://acme.com/blog/new", "https://acme.com/blog/month-only", "https://acme.com/blog/old", "https://acme.com/blog/undated",
  ]);
  assert.equal(out.pages[0].publishedAt, "2026-10-30T00:00:00.000Z");
  assert.equal(out.pages[1].publishedAt, null, "a month is never turned into a day");
  assert.deepEqual(out.skipped, { alreadyStored: 1, outsideSection: 3, noLink: 1, outOfRange: 2, duplicate: 1 });
});

test("selectListingItems limits a batch and reports the total", () => {
  const items = Array.from({ length: 12 }, (_, i) => item(`/blog/p${i}`, `2026-10-${String(i + 1).padStart(2, "0")}`));
  const out = selectListingItems(items, { listingUrl: "https://acme.com/blog", storedUrls: [], now, limit: 5 });
  assert.equal(out.total, 12);
  assert.equal(out.pages.length, 5);
  assert.equal(out.pages[0].url, "https://acme.com/blog/p11");
});

// --- Real D1 + service ----------------------------------------------------------

const html = (main: string, title = "Acme") => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><header><nav><a href="/product">Product</a></nav></header><main>${main}</main><footer><p>© Acme</p></footer></body></html>`;
const card = (n: number) => `<article><h2><a href="/blog/p${n}">Post number ${n}</a></h2><time datetime="2026-10-0${n}">Oct ${n}</time><p>Teaser for post number ${n}.</p></article>`;
const body = (n: number) => html(`<h1>Post number ${n}</h1><p>${`Acme announced something notable in post ${n}. `.repeat(12)}</p>`, `Post number ${n}`);

async function open(listingSource: string | (() => string), blockedPaths: string[] = []) {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
    "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
  );
  const repository = new D1CompetitiveIntelligenceRepository(db);
  await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self) VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', 0)").run();
  const requested: string[] = [];
  const fetcher = async (input: unknown) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
    const path = new URL(url).pathname;
    if (blockedPaths.includes(path)) return new Response("blocked", { status: 403 });
    if (path === "/sitemap.xml") return new Response(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[1, 2].map((n) => `<url><loc>https://acme.com/blog/p${n}</loc><lastmod>2026-10-0${n}</lastmod></url>`).join("")}</urlset>`, { headers: { "content-type": "application/xml" } });
    const post = /^\/blog\/p(\d)$/.exec(path);
    return new Response(path === "/blog" ? (typeof listingSource === "function" ? listingSource() : listingSource) : post ? body(Number(post[1])) : "not found", { status: path === "/blog" || post ? 200 : 404, headers: { "content-type": "text/html" } });
  };
  let counter = 0;
  const Service = loadCiService();
  const service = new Service({ repository, fetcher: fetcher as never, now: () => new Date("2026-11-17T10:00:00.000Z"), id: () => `id-${++counter}` });
  const source = await service.createSource("acme", { url: "https://acme.com/blog", label: "Blog" });
  return { mf, db, service, source, requested };
}

test("a captured blog root yields its unseen posts; they are fetched once, then nothing is left", async () => {
  const listing = html(`<h1>Blog</h1>${[1, 2, 3].map(card).join("")}`);
  const f = await open(listing);
  try {
    const scan = await f.service.scanSource(f.source.id);
    assert.equal(scan.status, "captured");

    const preview = await f.service.previewListingItems(f.source.id);
    assert.equal(preview.unseen, 3);
    assert.equal(f.requested.filter((url) => url.includes("/blog/p")).length, 0, "previewing fetches nothing");

    const run = await f.service.collectListingItems(f.source.id);
    assert.deepEqual([run.captured, run.failed], [3, 0]);
    const stored = (await f.db.prepare("SELECT canonical_url AS url, published_at AS publishedAt FROM ci_evidence WHERE company_id = 'acme' AND source_id IS NULL ORDER BY canonical_url").all<{ url: string; publishedAt: string }>()).results;
    assert.deepEqual(stored.map((row) => row.url), ["https://acme.com/blog/p1", "https://acme.com/blog/p2", "https://acme.com/blog/p3"]);
    assert.equal(stored[0].publishedAt, "2026-10-01T00:00:00.000Z");

    const fetchedBefore = f.requested.length;
    const again = await f.service.collectListingItems(f.source.id);
    assert.deepEqual([again.unseen, again.captured], [0, 0]);
    assert.equal(f.requested.length, fetchedBefore, "a second run fetches nothing");
  } finally {
    await f.mf.dispose();
  }
});

test("a source whose latest page is not a listing is refused with a reason", async () => {
  const f = await open(html(`<h1>Blog</h1><p>${"Plain page with prose and no repeated items. ".repeat(20)}</p>`));
  try {
    await f.service.scanSource(f.source.id);
    const preview = await f.service.previewListingItems(f.source.id);
    assert.equal(preview.unseen, 0);
    assert.ok("reason" in preview && preview.reason);
  } finally {
    await f.mf.dispose();
  }
});

test("page-list change: a new post on the blog root is reported against the previous capture", async () => {
  let posts = [1, 2, 3];
  const f = await open(() => html(`<h1>Blog</h1>${posts.map(card).join("")}`));
  try {
    await f.service.scanSource(f.source.id);
    const first = await f.service.pageListChange(f.source.id);
    assert.equal(first.comparable, false, "one capture has nothing to compare against");

    posts = [1, 2, 3, 4];
    const second = await f.service.scanSource(f.source.id);
    assert.equal(second.status, "captured");
    const change = await f.service.pageListChange(f.source.id);
    assert.ok(change.comparable);
    if (change.comparable) {
      assert.equal(change.basis, "items");
      assert.deepEqual(change.added.map((page) => page.url), ["https://acme.com/blog/p4"]);
      assert.equal(change.removed.length, 0);
      assert.equal(change.kept, 3);
      assert.match(change.summary, /^1 new page/);
    }
  } finally {
    await f.mf.dispose();
  }
});

test("a new post is read right after the scan that finds it; an unreadable one becomes an import request that closes when the page is stored", async () => {
  let posts = [1, 2, 3];
  const f = await open(() => html(`<h1>Blog</h1>${posts.map(card).join("")}`), ["/blog/p5"]);
  try {
    await f.db.prepare("UPDATE ci_sources SET monitoring_state = 'monitor' WHERE id = ?").bind(f.source.id).run();
    await f.service.scanSource(f.source.id);
    const pages = async () => (await f.db.prepare("SELECT canonical_url AS url, json_extract(metadata_json, '$.discovered_by') AS by FROM ci_evidence WHERE company_id = 'acme' AND source_id IS NULL ORDER BY canonical_url").all<{ url: string; by: string | null }>()).results;
    assert.deepEqual(await pages(), [], "the first capture only records the list");

    posts = [1, 2, 3, 4, 5];
    await f.service.scanSource(f.source.id);
    assert.deepEqual((await pages()).map((row) => [row.url, row.by]), [["https://acme.com/blog/p4", "page_list_diff"]], "the readable new post is stored, the blocked one is not");
    const open = async () => (await f.db.prepare("SELECT safe_error_code AS code, substr(fingerprint, instr(fingerprint, 'http')) AS url, primary_action AS action FROM ci_operational_issues WHERE status = 'open' AND stage = 'new_page'").all<{ code: string; url: string; action: string }>()).results;
    assert.deepEqual(await open(), [{ code: "NEW_PAGE_BLOCKED", url: "https://acme.com/blog/p5", action: "Import this page" }]);

    // The person imports the page by hand; the next change closes the request.
    await f.db.prepare("INSERT INTO ci_evidence (id, company_id, source_id, version_number, original_url, canonical_url, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json, created_at) VALUES ('manual-p5', 'acme', NULL, 1, 'https://acme.com/blog/p5', 'https://acme.com/blog/p5', 'Post 5', 'text/html', '2026-11-17T10:00:00.000Z', 'x', 'x', 'h5', 'h5', '{}', '2026-11-17T10:00:00.000Z')").run();
    posts = [1, 2, 3, 4, 5, 6];
    await f.service.scanSource(f.source.id);
    assert.deepEqual(await open(), [], "the request closes once the page is stored");
  } finally {
    await f.mf.dispose();
  }
});

const SCAN_REQUEST = "55555555-5555-4555-8555-555555555555";

test("a replayed Capture request shares one run and reports the saved outcome without fetching", async () => {
  const f = await open(html(`<h1>Blog</h1>${[1, 2].map(card).join("")}`));
  try {
    assert.equal((await f.service.sourceScanResult(f.source.id, SCAN_REQUEST)).status, "not_started");
    const first = await f.service.scanSource(f.source.id, { requestId: SCAN_REQUEST });
    assert.equal(first.status, "captured");
    const fetched = f.requested.length;
    const replay = await f.service.scanSource(f.source.id, { requestId: SCAN_REQUEST });
    assert.equal(replay.status, "captured");
    assert.equal(replay.operationId, first.operationId);
    assert.equal(replay.evidenceId, first.evidenceId);
    assert.equal(f.requested.length, fetched, "a replay never fetches again");
    const read = await f.service.sourceScanResult(f.source.id, SCAN_REQUEST);
    assert.deepEqual([read.status, read.evidenceId], ["captured", first.evidenceId]);
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM ci_evidence WHERE company_id = 'acme'").first<{ n: number }>())?.n, 1);
    // A new request on an unchanged page is a different, honest outcome.
    const again = await f.service.scanSource(f.source.id, { requestId: "66666666-6666-4666-8666-666666666666" });
    assert.equal(again.status, "unchanged");
    assert.equal((await f.service.sourceScanResult(f.source.id, "66666666-6666-4666-8666-666666666666")).status, "unchanged");
    assert.equal((await f.service.sourceScanResult("other-source", SCAN_REQUEST)).status, "not_started", "a request belongs to one source");
  } finally {
    await f.mf.dispose();
  }
});

const BACKFILL_REQUEST = "77777777-7777-4777-8777-777777777777";

test("a replayed Backfill request shares one run and reports the saved counts without fetching again", async () => {
  const f = await open(html(`<h1>Blog</h1>${[1, 2].map(card).join("")}`));
  try {
    assert.equal((await f.service.backfillResult(f.source.id, BACKFILL_REQUEST)).status, "not_started");
    const first = await f.service.runBackfill(f.source.id, { requestId: BACKFILL_REQUEST });
    assert.deepEqual([first.captured, first.failed], [2, 0]);
    const fetched = f.requested.length;
    const replay = await f.service.runBackfill(f.source.id, { requestId: BACKFILL_REQUEST });
    assert.equal("status" in replay ? replay.status : "", "succeeded");
    assert.equal(replay.captured, 2);
    assert.equal(f.requested.length, fetched, "a replay never fetches or spends a capture credit");
    const read = await f.service.backfillResult(f.source.id, BACKFILL_REQUEST);
    assert.deepEqual([read.status, read.captured, read.failed, read.message], ["succeeded", 2, 0, "2 pages added."]);
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM ci_evidence WHERE company_id = 'acme' AND source_id IS NULL").first<{ n: number }>())?.n, 2);
    assert.equal((await f.service.backfillResult("other-source", BACKFILL_REQUEST)).status, "not_started", "a request belongs to one source");
  } finally {
    await f.mf.dispose();
  }
});
