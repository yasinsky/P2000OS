import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { loadCustomerStories } from "../lib/competitive-intelligence/discovery/stories-server";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  for (const [id, name] of [["a", "Acme Co"], ["b", "Beta Co"]]) {
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES (?, ?, ?, 'competitor', 'active', ?, '[]', '[]', 'x', 'x')`).bind(id, name, id, `https://${id}.example/`).run();
  }
  return { mf, db, repository: new D1DiscoveryRepository(db) };
}

async function evidence(db: D1Database, input: { id: string; companyId: string; title: string; url: string; text: string; sourceId: string | null; published?: string | null; duplicateOf?: string | null }) {
  await db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, media_type, published_at, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, duplicate_of_id, metadata_json, created_at)
    VALUES (?, ?, 1, ?, ?, ?, 'text/html', ?, '2026-12-01T00:00:00Z', ?, ?, ?, ?, ?, ?, 'x')`)
    .bind(input.id, input.companyId, input.url, input.url, input.title, input.published ?? null, input.text, input.text, `o-${input.id}`, `n-${input.id}`, input.duplicateOf ?? null, JSON.stringify(input.sourceId ? { acquisition: "listing_item", listing_source_id: input.sourceId } : {})).run();
}

test("stories are the evidence collected from the monitored directory, read for facts, without archived, duplicate or error pages", async () => {
  const { mf, db, repository } = await open();
  try {
    const { workstream } = await repository.ensure({ companyId: "a", lane: "customer_cases", origin: "on_demand", now: "2026-12-01T00:00:00Z" });
    await repository.transition(workstream.id, "propose", { now: "2026-12-01T00:00:01Z" });
    await repository.transition(workstream.id, "confirm_monitor", { now: "2026-12-01T00:00:02Z", chosen: [{ sourceId: "src-1", url: "https://x.example/customers" }] });
    const bank = "Acme Bank is a bank in Europe. The close went from 12 days to 5. Cost fell by 32% in a year.";
    await evidence(db, { id: "s1", companyId: "a", title: "How Acme Bank cuts its close", url: "https://x.example/customers/acme-bank", text: bank, sourceId: "src-1", published: "2026-05-02T00:00:00Z" });
    await evidence(db, { id: "s2", companyId: "a", title: "Globex", url: "https://x.example/customers/globex", text: "Globex uses the product every day and likes it a lot.", sourceId: "src-1" });
    await evidence(db, { id: "dup", companyId: "a", title: "Dup", url: "https://x.example/customers/dup", text: bank, sourceId: "src-1", duplicateOf: "s1" });
    await evidence(db, { id: "gone", companyId: "a", title: "Archived", url: "https://x.example/customers/gone", text: bank, sourceId: "src-1" });
    await db.prepare("INSERT INTO ci_evidence_archive (evidence_id, archived_at) VALUES ('gone', '2026-12-01T00:00:00Z')").run();
    await evidence(db, { id: "err", companyId: "a", title: "404 Not Found", url: "https://x.example/customers/missing", text: "Page not found. The page you are looking for does not exist.", sourceId: "src-1" });
    await evidence(db, { id: "other", companyId: "a", title: "Blog post", url: "https://x.example/blog/post", text: bank, sourceId: "src-blog" });
    await evidence(db, { id: "plain", companyId: "a", title: "Not from a listing", url: "https://x.example/about", text: bank, sourceId: null });

    const loaded = await loadCustomerStories({ db, repository });
    assert.equal(loaded?.length, 1);
    const company = loaded![0]!;
    assert.equal(company.companyName, "Acme Co");
    assert.equal(company.directoryUrl, "https://x.example/customers");
    assert.deepEqual(company.stories.map((story) => story.evidenceId), ["s1", "s2"], "dated first, then undated; archived, duplicate, error and other-source pages are out");
    assert.equal(company.stories[0]!.facts.customer, "Acme Bank");
    assert.equal(company.stories[0]!.facts.industry, "Banking and financial services");
    assert.equal(company.stories[0]!.facts.results.length, 2);
    assert.equal(company.stories[1]!.facts.industry, null);
    assert.equal(company.summary.count, 2);
    assert.equal(company.summary.withResults, 1);
    assert.deepEqual(await loadCustomerStories({ db, repository, companyId: "b" }), []);
  } finally { await mf.dispose(); }
});

test("a lane that was never confirmed has no stories, and the loader says nothing exists before the tables do", async () => {
  const { mf, db, repository } = await open();
  try {
    await repository.ensure({ companyId: "a", lane: "customer_cases", origin: "on_demand", now: "2026-12-01T00:00:00Z" });
    assert.deepEqual(await loadCustomerStories({ db, repository }), []);
    assert.equal(await loadCustomerStories({ db, repository: { ready: async () => false } as unknown as D1DiscoveryRepository }), null);
  } finally { await mf.dispose(); }
});
