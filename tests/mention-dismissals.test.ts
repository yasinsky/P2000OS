import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadMentions, setMentionDismissed } from "../lib/competitive-intelligence/mentions-server";

test("a page set aside as not about the company leaves the list, stays findable, and can be put back", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    for (const [id, name, site] of [["v", "Vicosight", "vicosight.com"], ["w", "Workiva", "workiva.com"]]) {
      await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
        VALUES (?, ?, ?, 'competitor', 'active', ?, '[]', '[]', 'x', 'x')`).bind(id, name, id, `https://${site}/`).run();
    }
    for (const [id, text] of [["m1", "Teams switching from Vicosight to us save time."], ["m2", "Vicosight Australia runs a local office."]]) {
      await db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, media_type, published_at, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json, created_at)
        VALUES (?, 'w', 1, ?, ?, ?, 'text/html', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z', 'x', ?, ?, ?, '{}', 'x')`).bind(id, `https://workiva.com/${id}`, `https://workiva.com/${id}`, `Page ${id}`, text, `o-${id}`, `n-${id}`).run();
    }
    const vicosight = { id: "v", name: "Vicosight", websiteUrl: "https://vicosight.com/" };
    assert.deepEqual((await loadMentions(db, vicosight)).map((item) => [item.evidenceId, Boolean(item.dismissed)]).sort(), [["m1", false], ["m2", false]]);

    await setMentionDismissed(db, "v", "m2", true);
    await setMentionDismissed(db, "v", "m2", true);
    const after = await loadMentions(db, vicosight);
    assert.deepEqual(after.filter((item) => !item.dismissed).map((item) => item.evidenceId), ["m1"]);
    assert.deepEqual(after.filter((item) => item.dismissed).map((item) => item.evidenceId), ["m2"], "kept so a person can put it back");
    assert.deepEqual((await loadMentions(db, { id: "w", name: "Workiva", websiteUrl: "https://workiva.com/" })).filter((item) => item.dismissed), [], "the decision is for one company");

    await setMentionDismissed(db, "v", "m2", false);
    assert.equal((await loadMentions(db, vicosight)).some((item) => item.dismissed), false);
  } finally { await mf.dispose(); }
});
