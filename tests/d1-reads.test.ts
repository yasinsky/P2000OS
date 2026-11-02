import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { tableExists } from "../lib/table-exists";

test("a table seen once isn't checked again; a missing one is", async () => {
  let checks = 0;
  const db = {
    prepare: (sql: string) => ({ bind: (name: string) => ({ first: async () => { checks += 1; assert.match(sql, /sqlite_master/); return name === "ci_events" ? { present: 1 } : null; } }) }),
  } as unknown as D1Database;
  assert.equal(await tableExists(db, "ci_events"), true);
  assert.equal(await tableExists(db, "ci_events"), true);
  assert.equal(await tableExists(db, "persona_profiles"), false);
  assert.equal(await tableExists(db, "persona_profiles"), false);
  assert.equal(checks, 3);
});

test("in-app links don't load pages in the background", async () => {
  const files: string[] = [];
  for (const root of ["app", "components"]) {
    for (const entry of await readdir(root, { recursive: true })) if (String(entry).endsWith(".tsx")) files.push(`${root}/${entry}`);
  }
  for (const file of files) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /<Link(?=[\s>])(?! prefetch=\{false\})/, file);
  }
});

test("the company summary counts sources, evidence and scans without multiplying them", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
        if (sql.trim()) await db.prepare(sql).run();
      }
    }
    const at = "2026-11-01T10:00:00.000Z";
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(at, at).run();
    for (const id of ["s1", "s2"]) {
      await db.prepare(`INSERT INTO ci_sources (id, company_id, url, canonical_url, source_type, label, created_at, updated_at) VALUES (?, 'acme', ?, ?, 'blog', 'Blog', ?, ?)`)
        .bind(id, `https://acme.com/${id}`, `https://acme.com/${id}`, at, at).run();
    }
    for (const [id, retrieved] of [["e1", "2026-10-01T00:00:00.000Z"], ["e2", "2026-10-20T00:00:00.000Z"], ["e3", "2026-10-25T00:00:00.000Z"]]) {
      await db.prepare(`INSERT INTO ci_evidence (id, company_id, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
        VALUES (?, 'acme', ?, 'text/plain', ?, 'x', 'x', ?, ?)`).bind(id, id, retrieved, id, id).run();
    }
    await db.prepare("INSERT INTO ci_evidence_archive (evidence_id, archived_at) VALUES ('e3', ?)").bind(at).run();
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const [acme] = await new D1CompetitiveIntelligenceRepository(db).listCompanyPortfolio({ category: "competitor" });
    assert.equal(acme.sourceCount, 2);
    assert.equal(acme.evidenceCount, 2);
    assert.equal(acme.latestSuccessfulUpdateAt, "2026-10-20T00:00:00.000Z");
  } finally {
    await mf.dispose();
  }
});
