import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { D1PageTemplateRepository } from "../lib/competitive-intelligence/page-template-repository";
import { settleUncertainTemplates } from "../lib/competitive-intelligence/page-type-ai";
import type { AiReasoningRouter } from "../lib/ai-routing/router";

const now = "2026-11-16T10:00:00.000Z";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
    "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
  );
  const ci = new D1CompetitiveIntelligenceRepository(db);
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(now, now).run();
  const rows = async <T,>(sql: string, ...params: unknown[]): Promise<T[]> => (await db.prepare(sql).bind(...params).all<T>()).results as T[];
  return { mf, db, ci, rows, templates: new D1PageTemplateRepository(db) };
}

type Fixture = Awaited<ReturnType<typeof open>>;

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
const prose = (n: number) => `<p>Paragraph ${n} with enough words to count as readable content for the page, ${"filler ".repeat(30)}</p>`;

async function capture(f: Fixture, id: string, path: string, html: string) {
  const url = `https://acme.com${path}`;
  const evidence = {
    id, companyId: "acme", sourceId: null, versionNumber: 1, previousEvidenceId: null, duplicateOfId: null, originalUrl: url, canonicalUrl: url,
    title: id, author: null, language: "en", mediaType: "text/html", publishedAt: null, retrievedAt: now, originalContent: html,
    normalizedContent: html, originalHash: `${id}-o`, normalizedHash: `${id}-n`, metadata: {},
  };
  await f.ci.insertEvidence(evidence);
  await f.ci.recordPageStructureShadow(evidence);
}

const typeOf = async (f: Fixture, id: string) => (await f.rows<{ page_type: string; page_type_confidence: number; page_type_source: string }>(
  "SELECT page_type, page_type_confidence, page_type_source FROM ci_page_structures WHERE evidence_id = ?", id))[0];

test("pages get a type at write time and posts of one blog share a single template", async () => {
  const f = await open();
  try {
    for (const n of [1, 2, 3]) await capture(f, `post${n}`, `/blog/post-number-${n}`, page(`Post ${n}`, prose(n) + prose(n + 10)));
    await capture(f, "pricing", "/pricing", page("Pricing", prose(1) + prose(2)));
    assert.equal((await typeOf(f, "post1")).page_type, "blog_post");
    assert.equal((await typeOf(f, "pricing")).page_type, "pricing");
    const templates = await f.templates.list();
    const blog = templates.find((template) => template.pageType === "blog_post");
    assert.ok(blog && blog.hitCount === 3, JSON.stringify(templates));
    assert.equal(templates.length, 2);
  } finally { await f.mf.dispose(); }
});

test("an unsure template is settled once by the model and the answer is reused for later pages", async () => {
  const f = await open();
  try {
    await capture(f, "w1", "/training-and-webinars", page("Training and webinars", prose(1) + prose(2)));
    const unsure = await f.templates.uncertain(5);
    assert.equal(unsure.length, 1);
    assert.ok(unsure[0].confidence < 0.7);

    const seen: Array<{ input: unknown; taskKind: string }> = [];
    const router = {
      execute: async (request: { input: unknown; taskKind: string }) => {
        seen.push(request);
        return { status: "completed", output: { pageType: "landing", confidence: 90, rationale: "Webinar sign-up page." }, selectedModelId: "test-model" };
      },
    } as unknown as AiReasoningRouter;
    const result = await settleUncertainTemplates({ templates: f.templates, router, limit: 5, operationId: "op", now: () => new Date(now) });
    assert.deepEqual([result.examined, result.settled, result.failed.length], [1, 1, 0]);
    assert.equal(seen[0].taskKind, "classification");
    const sent = JSON.stringify(seen[0].input);
    assert.ok(sent.includes("Training and webinars") && sent.length < 6_000, "a compact description, not the page");
    assert.equal((await typeOf(f, "w1")).page_type, "landing");

    // A second page under the same template takes the settled type without another model call.
    await capture(f, "w2", "/training-and-webinars", page("Training and webinars", prose(3) + prose(4)));
    assert.deepEqual(await typeOf(f, "w2"), { page_type: "landing", page_type_confidence: 0.9, page_type_source: "template" });
    assert.equal((await f.templates.list())[0].source, "ai");
    assert.equal((await f.templates.uncertain(5)).length, 0);
    assert.equal((await settleUncertainTemplates({ templates: f.templates, router, limit: 5, operationId: "op2" })).examined, 0);
  } finally { await f.mf.dispose(); }
});

test("a model answer outside the allowed types, a missing router and a thrown error change nothing", async () => {
  const f = await open();
  try {
    await capture(f, "w1", "/training-and-webinars", page("Training", prose(1) + prose(2)));
    const bad = { execute: async () => ({ status: "completed", output: { pageType: "podcast", confidence: 99, rationale: "x" } }) } as unknown as AiReasoningRouter;
    assert.equal((await settleUncertainTemplates({ templates: f.templates, router: bad, limit: 5, operationId: "o" })).skipped, 1);
    const boom = { execute: async () => { throw new Error("provider down"); } } as unknown as AiReasoningRouter;
    const failed = await settleUncertainTemplates({ templates: f.templates, router: boom, limit: 5, operationId: "o" });
    assert.equal(failed.failed.length, 1);
    assert.equal((await settleUncertainTemplates({ templates: f.templates, router: async () => null, limit: 5, operationId: "o" })).examined, 0);
    assert.equal((await f.templates.list())[0].source, "heuristic");
    assert.equal((await typeOf(f, "w1")).page_type_source, "heuristic");
  } finally { await f.mf.dispose(); }
});

test("classifyStored types rows recorded before page types existed, without a model", async () => {
  const f = await open();
  try {
    for (const n of [1, 2]) await capture(f, `post${n}`, `/blog/post-number-${n}`, page(`Post ${n}`, prose(n) + prose(n + 10)));
    await f.db.prepare("UPDATE ci_page_structures SET page_type = NULL, page_type_confidence = NULL, page_type_source = NULL").run();
    await f.db.prepare("DELETE FROM ci_page_templates").run();
    const result = await f.templates.classifyStored(100, now);
    assert.deepEqual(result, { classified: 2, remaining: 0 });
    assert.equal((await typeOf(f, "post1")).page_type, "blog_post");
    assert.equal((await f.templates.list())[0].hitCount, 2);
  } finally { await f.mf.dispose(); }
});

test("before migration 0048 the structure is still recorded, just without a type", async () => {
  const f = await open();
  try {
    await f.db.prepare("DROP TABLE ci_page_templates").run();
    await capture(f, "post1", "/blog/post-number-1", page("Post 1", prose(1) + prose(2)));
    const row = (await f.rows<{ page_type: string | null; block_count: number }>("SELECT page_type, block_count FROM ci_page_structures WHERE evidence_id = 'post1'"))[0];
    assert.equal(row.page_type, null);
    assert.ok(row.block_count > 0);
  } finally { await f.mf.dispose(); }
});
