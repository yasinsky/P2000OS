import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { D1PageStructureRepository } from "../lib/competitive-intelligence/page-structure-repository";
import { recordPageStructureShadow } from "../lib/competitive-intelligence/page-structure-shadow";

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

const page = (main: string) => `<!doctype html><html lang="en"><head><title>Acme</title></head><body>
<header><nav><a href="/product">Product</a></nav></header><main>${main}</main><footer><p>© Acme</p></footer></body></html>`;
const card = (n: number) => `<article><h2><a href="/blog/p${n}">Post number ${n}</a></h2><time datetime="2026-03-0${n}">Mar ${n}</time><p>Teaser for post number ${n}.</p></article>`;
const newsletter = `<p>Join our weekly newsletter for product updates and launch notes.</p>`;

async function store(f: Fixture, id: string, url: string, html: string, mediaType = "text/html; charset=utf-8") {
  const evidence = {
    id, companyId: "acme", sourceId: null, versionNumber: 1, previousEvidenceId: null, duplicateOfId: null,
    originalUrl: url, canonicalUrl: url, title: id, author: null, language: "en", mediaType, publishedAt: null,
    retrievedAt: now, originalContent: html, normalizedContent: html, originalHash: `${id}-o`, normalizedHash: `${id}-n`, metadata: {},
  };
  await f.ci.insertEvidence(evidence);
  return evidence;
}

test("a stored blog root gets blocks, items and content links in shadow tables; re-recording replaces, not duplicates", async () => {
  const f = await open();
  try {
    const evidence = await store(f, "root", "https://acme.com/blog", page(`<h1>Blog</h1>${card(1)}${card(2)}${card(3)}<a class="btn" href="/demo">Book a demo</a>`));
    assert.equal(await f.ci.recordPageStructureShadow(evidence), true);
    assert.equal(await f.ci.recordPageStructureShadow(evidence), true);
    const structure = await f.ci.pageStructures.get("root");
    assert.equal(structure?.item_count, 3);
    assert.equal(structure?.path_pattern, "acme.com/blog");
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_page_structures"))[0].n, 1);
    const items = await f.all<{ title: string; url: string; date_iso: string }>("SELECT title, url, date_iso FROM ci_page_items WHERE evidence_id = 'root' ORDER BY ordinal");
    assert.deepEqual(items.map((item) => item.url), ["https://acme.com/blog/p1", "https://acme.com/blog/p2", "https://acme.com/blog/p3"]);
    assert.equal(items[0].date_iso, "2026-03-01");
    const blocks = await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_page_blocks WHERE evidence_id = 'root'");
    assert.equal(blocks[0].n, structure?.block_count);
    const links = await f.all<{ kind: string; text: string }>("SELECT kind, text FROM ci_page_links WHERE evidence_id = 'root'");
    assert.ok(links.some((link) => link.kind === "cta" && link.text === "Book a demo"));
    assert.ok(!links.some((link) => link.text === "Product"), "navigation links are not stored");
  } finally { await f.mf.dispose(); }
});

test("a block repeated across three pages of the site becomes boilerplate on the next page", async () => {
  const f = await open();
  try {
    for (const n of [1, 2, 3]) {
      const evidence = await store(f, `p${n}`, `https://acme.com/blog/p${n}`, page(`<p>Unique body paragraph number ${n} about the launch.</p>${newsletter}`));
      await f.ci.recordPageStructureShadow(evidence);
    }
    const next = await store(f, "p4", "https://acme.com/blog/p4", page(`<p>Unique body paragraph number 4 about the launch.</p>${newsletter}`));
    await f.ci.recordPageStructureShadow(next);
    const roles = await f.all<{ preview: string; role: string }>("SELECT preview, role FROM ci_page_blocks WHERE evidence_id = 'p4'");
    assert.equal(roles.find((row) => row.preview.startsWith("Join our weekly"))?.role, "boilerplate");
    assert.equal(roles.find((row) => row.preview.startsWith("Unique body"))?.role, "primary");
  } finally { await f.mf.dispose(); }
});

test("non-HTML evidence, the kill switch and store failures are all silent no-ops", async () => {
  const f = await open();
  try {
    const pdf = await store(f, "doc", "https://acme.com/spec.pdf", "Plain extracted text, no markup.", "text/plain; charset=utf-8");
    assert.equal(await f.ci.recordPageStructureShadow(pdf), false);
    const html = await store(f, "off", "https://acme.com/x", page("<p>Some real paragraph content here.</p>"));
    assert.equal(await recordPageStructureShadow(f.ci.pageStructures, html, now, { PAGE_STRUCTURE_SHADOW: "off" }), false);
    const broken = { chromeBlockIds: async () => { throw new Error("D1 unavailable"); }, record: async () => true };
    assert.equal(await recordPageStructureShadow(broken, html, now, {}), false);
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_page_structures"))[0].n, 0);
  } finally { await f.mf.dispose(); }
});

test("a heavy page is written in small batches with the structure row last, so a failed write stays pending", async () => {
  const f = await open();
  try {
    const paragraphs = Array.from({ length: 1_500 }, (_, index) => `<p>Release note paragraph number ${index} describing a change.</p>`).join("");
    const evidence = await store(f, "heavy", "https://acme.com/release-notes", page(paragraphs));
    const sizes: number[] = [];
    const spy = {
      prepare: (sql: string) => f.db.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => { sizes.push(statements.length); return f.db.batch(statements); },
    } as unknown as D1Database;
    assert.equal(await recordPageStructureShadow(new D1PageStructureRepository(spy), evidence, now, {}), true);
    assert.ok(sizes.length >= 3 && sizes.every((size) => size <= 10), `batch sizes ${sizes.join(",")}`);
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_page_blocks WHERE evidence_id = 'heavy'"))[0].n, 200);

    // A write that dies part-way leaves no structure row, so the evidence is still pending for a retry.
    await f.db.prepare("DELETE FROM ci_page_structures").run();
    let calls = 0;
    const failing = {
      prepare: (sql: string) => f.db.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => { calls += 1; if (calls === 3) throw new Error("killed"); return f.db.batch(statements); },
    } as unknown as D1Database;
    assert.equal(await recordPageStructureShadow(new D1PageStructureRepository(failing), evidence, now, {}), false);
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_page_structures"))[0].n, 0);
    assert.equal(await recordPageStructureShadow(new D1PageStructureRepository(f.db as unknown as D1Database), evidence, now, {}), true);
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_page_blocks WHERE evidence_id = 'heavy'"))[0].n, 200);
  } finally { await f.mf.dispose(); }
});
