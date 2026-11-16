import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { buildCardInput, clip, contentFingerprint, leadsTo, pageCardSchema, validatePageCard } from "../lib/competitive-intelligence/page-card";
import { CARD_OUTPUT_TOKENS, writePageCards } from "../lib/competitive-intelligence/page-card-ai";
import { D1PageCardRepository } from "../lib/competitive-intelligence/page-card-repository";
import { parsePageStructure } from "../lib/competitive-intelligence/page-structure";
import { D1PageStructureRepository } from "../lib/competitive-intelligence/page-structure-repository";
import type { AiReasoningRouter } from "../lib/ai-routing/router";

const now = "2026-11-16T10:00:00.000Z";
const URL_POST = "https://acme.com/blog/audit-trails-launch";

const post = (extra = "") => `<!doctype html><html lang="en"><head><title>Acme launches audit trails</title></head><body>
<header><nav><a href="/product">Product</a><a href="/pricing">Pricing</a></nav></header>
<main><article><h1>Acme launches audit trails</h1>
<p>Published March 4, 2026 by the Acme product team.</p>
<p>Audit trails record every change to a workspace, so security teams can answer who changed what and when.</p>
<p>The feature is included in the Enterprise plan at $49 per seat per month, with 12 months of history.</p>
${extra}
<a class="btn" href="https://acme.com/pricing">See pricing</a>
<a href="https://acme.com/contact">Talk to sales</a>
</article></main><footer><p>© Acme</p></footer></body></html>`;

const parsed = () => parsePageStructure(post(), { url: URL_POST });
const aliasOf = (input: ReturnType<typeof buildCardInput>, includes: string) => [...input.blocks].find(([, block]) => block.text.includes(includes))?.[0] as string;
const linkAlias = (input: ReturnType<typeof buildCardInput>, text: string) => [...input.links].find(([, link]) => link.text === text)?.[0] as string;

test("the card input offers aliases for readable blocks and calls to action, never navigation or footer", () => {
  const page = parsed();
  const input = buildCardInput(page, "blog_post", URL_POST);
  const texts = [...input.blocks.values()].map((block) => block.text);
  assert.ok(texts.some((text) => text.includes("$49 per seat")));
  assert.ok(!texts.some((text) => text === "Product" || text.includes("© Acme")));
  assert.ok([...input.links.values()].some((link) => link.text === "See pricing"));
  assert.ok(![...input.links.values()].some((link) => link.text === "Product"));
  assert.equal(input.fingerprint, contentFingerprint(parsePageStructure(post(), { url: URL_POST })));
  assert.notEqual(input.fingerprint, contentFingerprint(parsePageStructure(post("<p>An extra paragraph about a new region.</p>"), { url: URL_POST })));
});

test("a supported card resolves pointers to stored text; unsupported figures, dates and links are dropped and listed", () => {
  const page = parsed();
  const input = buildCardInput(page, "blog_post", URL_POST);
  const price = aliasOf(input, "$49");
  const audit = aliasOf(input, "Audit trails record");
  const dated = aliasOf(input, "Published March 4");
  const result = validatePageCard({
    purpose: "Announce the audit trails feature.", reader: "Security and IT admins", summary: "Acme adds audit trails to Enterprise.", takeaway: "Enterprise buyers get change history.",
    topics: ["product", "pricing", "not-a-topic"], keywords: ["Audit Trails", "audit trails", "enterprise"],
    entities: [{ name: "Acme", kind: "company" }, { name: "acme", kind: "company" }],
    dates: [{ date: "2026-03-04", meaning: "published", block: dated }, { date: "2025-01-01", meaning: "effective", block: dated }],
    figures: [{ value: "$49", unit: "per seat per month", what: "Enterprise price", block: price }, { value: "$99", unit: null, what: "invented price", block: price }],
    keyPoints: [{ point: "Audit trails record every change.", blocks: [audit] }, { point: "Made-up point.", blocks: ["b99"] }],
    mainBlocks: [audit, price, "b99"], secondaryBlocks: [price, dated],
    ctas: [{ link: linkAlias(input, "See pricing"), intent: "buy" }, { link: "l99", intent: "demo" }],
  }, input, page, "blog_post");
  assert.equal(result.rejection, null);
  const card = result.card!;
  assert.deepEqual(card.topics, ["product", "pricing"]);
  assert.deepEqual(card.keywords, ["audit trails", "enterprise"]);
  assert.equal(card.entities.length, 1);
  assert.deepEqual(card.dates.map((date) => date.iso), ["2026-03-04"]);
  assert.deepEqual(card.figures.map((figure) => figure.value), ["$49"]);
  assert.equal(card.keyPoints.length, 1);
  assert.ok(card.keyPoints[0].excerpts[0].startsWith("Audit trails record"), "excerpt is the stored block text");
  assert.deepEqual(card.mainBlockIds.length, 2);
  assert.deepEqual(card.secondaryBlockIds.length, 1, "a block already marked main is not also secondary");
  assert.deepEqual([card.ctas[0].label, card.ctas[0].href, card.ctas[0].leadsTo, card.ctas[0].internal], ["See pricing", "https://acme.com/pricing", "pricing", true]);
  assert.equal(card.ctas.length, 1);
  assert.equal(result.dropped.length, 4, result.dropped.join(" | "));
});

test("a card with nothing the page supports is rejected, and a listing may rest on its items", () => {
  const page = parsed();
  const input = buildCardInput(page, "blog_post", URL_POST);
  assert.equal(validatePageCard({ purpose: "x y z", summary: "a b c", keyPoints: [{ point: "No block.", blocks: ["b99"] }], mainBlocks: ["b1"] }, input, page, "blog_post").rejection, "NO_SUPPORTED_KEY_POINTS");
  assert.equal(validatePageCard({ purpose: "", summary: "" }, input, page, "blog_post").rejection, "MISSING_PURPOSE_OR_SUMMARY");
  assert.equal(validatePageCard("nope", input, page, "blog_post").rejection, "NOT_AN_OBJECT");

  const root = parsePageStructure(`<html><body><main><h1>Blog</h1>${[1, 2, 3].map((n) => `<article><h2><a href="/blog/p${n}">Post ${n} title</a></h2><time datetime="2026-03-0${n}">Mar ${n}</time><p>Teaser ${n} text.</p></article>`).join("")}</main></body></html>`, { url: "https://acme.com/blog" });
  const listing = buildCardInput(root, "blog_index", "https://acme.com/blog");
  assert.equal((listing.prompt.items as unknown[]).length, 3);
  const accepted = validatePageCard({ purpose: "List posts.", summary: "Three recent posts.", keyPoints: [], mainBlocks: [] }, listing, root, "blog_index");
  assert.equal(accepted.rejection, null);
  assert.equal(leadsTo("mailto:sales@acme.com"), null);
});

// --- Real D1 -----------------------------------------------------------------------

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
  return { mf, db, ci, cards: new D1PageCardRepository(db), structures: new D1PageStructureRepository(db) };
}

async function capture(f: Awaited<ReturnType<typeof open>>, id: string, html: string, url = URL_POST) {
  const evidence = {
    id, companyId: "acme", sourceId: null, versionNumber: 1, previousEvidenceId: null, duplicateOfId: null, originalUrl: url, canonicalUrl: url,
    title: id, author: null, language: "en", mediaType: "text/html", publishedAt: null, retrievedAt: now, originalContent: html,
    normalizedContent: html, originalHash: `${id}-o`, normalizedHash: `${id}-n`, metadata: {},
  };
  await f.ci.insertEvidence(evidence);
  await f.ci.recordPageStructureShadow(evidence);
}

function fakeRouter(answer: (prompt: Record<string, unknown>) => unknown) {
  const calls: Array<Record<string, unknown>> = [];
  const budgets: number[] = [];
  const router = {
    execute: async (request: { input: Record<string, unknown>; expectedOutputTokens?: number }) => {
      calls.push(request.input);
      budgets.push(request.expectedOutputTokens ?? 0);
      return { status: "completed", output: answer(request.input), selectedModelId: "test-model", usage: { estimatedCostUsd: 0.01, latencyMs: 5 } };
    },
  } as unknown as AiReasoningRouter;
  return { router, calls, budgets };
}

const goodAnswer = (prompt: Record<string, unknown>) => {
  const blocks = prompt.blocks as Array<{ id: string; text: string }>;
  return {
    purpose: "Announce a feature.", reader: null, summary: "A feature is announced.", takeaway: "Check the plan.", topics: ["product"],
    keyPoints: [{ point: "A feature is announced.", blocks: [blocks[1].id] }], mainBlocks: [blocks[1].id],
  };
};

test("cards are written once per distinct content: an unchanged recapture reuses, a changed page asks the model again", async () => {
  const f = await open();
  try {
    await capture(f, "v1", post());
    await capture(f, "v2", post());
    await capture(f, "v3", post("<p>A new paragraph announcing a second region for data storage.</p>"));
    const { router, calls, budgets } = fakeRouter(goodAnswer);
    const run = await writePageCards({ cards: f.cards, structures: f.structures, router, limit: 10, operationId: "op", now: () => new Date(now) });
    assert.deepEqual([run.examined, run.written, run.reused, run.rejected, run.failed.length], [3, 2, 1, 0, 0]);
    assert.equal(calls.length, 2, "the unchanged recapture made no model call");
    // Production: a 1,400-token budget cut most cards off mid-JSON (the budget is the provider's output cap).
    assert.ok(CARD_OUTPUT_TOKENS >= 3_000 && budgets.every((budget) => budget === CARD_OUTPUT_TOKENS));
    assert.equal(run.costUsd, 0.02);
    const saved = await f.cards.list(10);
    assert.deepEqual(saved.map((card) => card.status).sort(), ["ok", "ok", "reused"]);
    const reused = saved.find((card) => card.status === "reused");
    assert.equal(reused?.reusedFrom, "v1");
    assert.equal(reused?.card?.purpose, "Announce a feature.");
    assert.equal((await f.cards.stats())?.pending, 0);
    assert.equal((await writePageCards({ cards: f.cards, structures: f.structures, router, limit: 10, operationId: "op2" })).examined, 0);
  } finally { await f.mf.dispose(); }
});

test("a rejected card is stored once, not retried, and retried only when cleared", async () => {
  const f = await open();
  try {
    await capture(f, "v1", post());
    const bad = fakeRouter(() => ({ purpose: "A page.", summary: "Something.", takeaway: "t", topics: [], keyPoints: [{ point: "Invented.", blocks: ["b99"] }], mainBlocks: ["b99"] }));
    const first = await writePageCards({ cards: f.cards, structures: f.structures, router: bad.router, limit: 5, operationId: "op" });
    assert.deepEqual([first.rejected, first.written], [1, 0]);
    assert.equal((await f.cards.list(5))[0].rejection, "NO_SUPPORTED_KEY_POINTS");
    assert.equal((await writePageCards({ cards: f.cards, structures: f.structures, router: bad.router, limit: 5, operationId: "op" })).examined, 0);
    assert.equal(await f.cards.clearRejected(), 1);
    const good = fakeRouter(goodAnswer);
    assert.equal((await writePageCards({ cards: f.cards, structures: f.structures, router: good.router, limit: 5, operationId: "op" })).written, 1);
  } finally { await f.mf.dispose(); }
});

test("model failures and a missing router leave pages pending", async () => {
  const f = await open();
  try {
    await capture(f, "v1", post());
    const down = { execute: async () => { throw new Error("provider down"); } } as unknown as AiReasoningRouter;
    const failed = await writePageCards({ cards: f.cards, structures: f.structures, router: down, limit: 5, operationId: "op" });
    assert.equal(failed.failed.length, 1);
    const unresolved = { execute: async () => ({ status: "unresolved", unresolvedReason: "no eligible model", usage: { latencyMs: 1 } }) } as unknown as AiReasoningRouter;
    assert.equal((await writePageCards({ cards: f.cards, structures: f.structures, router: unresolved, limit: 5, operationId: "op" })).failed[0].reason, "no eligible model");
    assert.equal((await writePageCards({ cards: f.cards, structures: f.structures, router: async () => null, limit: 5, operationId: "op" })).examined, 0);
    assert.equal(await f.cards.pendingCount(), 1);
  } finally { await f.mf.dispose(); }
});

// Production failure: the primary model rejected the request because optional properties are not
// allowed in strict structured output, and the fallback model overshot tight length limits.
test("the card schema is strict-output safe: every property required at every level, and tolerant of long model output", () => {
  const check = (schema: Record<string, unknown>, path: string) => {
    if (schema.type === "object" || (Array.isArray(schema.type) && schema.type.includes("object"))) {
      const keys = Object.keys((schema.properties ?? {}) as object).sort();
      assert.deepEqual([...((schema.required ?? []) as string[])].sort(), keys, `${path} must require every property`);
      assert.equal(schema.additionalProperties, false, `${path} must forbid extra properties`);
      for (const [name, child] of Object.entries((schema.properties ?? {}) as Record<string, Record<string, unknown>>)) check(child, `${path}.${name}`);
    }
    if (schema.items) check(schema.items as Record<string, unknown>, `${path}[]`);
  };
  check(pageCardSchema as unknown as Record<string, unknown>, "$");

  const page = parsed();
  const input = buildCardInput(page, "blog_post", URL_POST);
  const audit = aliasOf(input, "Audit trails record");
  const long = "word ".repeat(120);
  const result = validatePageCard({
    purpose: long, reader: null, summary: long, takeaway: long, topics: [], keywords: Array.from({ length: 20 }, (_, index) => `keyword ${index}`),
    entities: [], dates: [{ date: "2026", meaning: "published", block: null }], figures: [], secondaryBlocks: [], ctas: [],
    keyPoints: [{ point: long, blocks: [audit] }], mainBlocks: [audit],
  }, input, page, "blog_post");
  assert.equal(result.rejection, null);
  assert.ok(result.card!.summary.length <= 320 && result.card!.purpose.length <= 200 && result.card!.takeaway.length <= 240);
  assert.ok(result.card!.keyPoints[0].point.length <= 220);
  assert.equal(result.card!.keywords.length, 8);
  assert.equal(result.card!.dates.length, 0, "a year alone is not a supported date");
});

// Found on the first real card: a summary cut mid-word, "#N/A" kept as a figure, page-metadata dates dropped.
test("trimming ends at a word, figures must be numbers, and page-metadata dates are supported even when cited with a block", () => {
  assert.equal(clip("short", 20), "short");
  const clipped = clip("Concise profile of the connected reporting platform and its expansion strategy", 40);
  assert.ok(clipped.length <= 40);
  assert.equal(clipped, "Concise profile of the connected…");

  const html = `<!doctype html><html><head><title>Profile</title><meta property="article:modified_time" content="2026-05-13T08:00:00Z"></head><body><main><h1>Profile</h1>
    <p>Revenue (FY2024): #N/A and 1,200 employees across 40 countries in the company's offices.</p><p>It was founded in 2008 and rebranded later.</p></main></body></html>`;
  const page = parsePageStructure(html, { url: "https://acme.com/profile" });
  const input = buildCardInput(page, "blog_post", "https://acme.com/profile");
  const block = aliasOf(input, "Revenue");
  const result = validatePageCard({
    purpose: "Profile.", reader: null, summary: "A company profile.", takeaway: "Know the company.", topics: [], keywords: [], entities: [], ctas: [], secondaryBlocks: [],
    dates: [{ date: "2026-05-13", meaning: "updated", block }],
    figures: [{ value: "#N/A", unit: null, what: "Revenue", block }, { value: "1,200", unit: "employees", what: "Headcount", block }],
    keyPoints: [{ point: "A company with offices in many countries.", blocks: [block] }], mainBlocks: [block],
  }, input, page, "blog_post");
  assert.deepEqual(result.card!.figures.map((figure) => figure.value), ["1,200"]);
  assert.deepEqual(result.card!.dates.map((date) => date.iso), ["2026-05-13"]);
});

// Production: after the schema stopped requiring at least one main block, the model sometimes marked none.
test("when the model marks no main block that resolves, the blocks behind its key points are the main information", () => {
  const page = parsed();
  const input = buildCardInput(page, "blog_post", URL_POST);
  const audit = aliasOf(input, "Audit trails record");
  const base = { purpose: "Announce.", reader: null, summary: "A feature.", takeaway: "Check.", topics: [], keywords: [], entities: [], dates: [], figures: [], secondaryBlocks: [], ctas: [] };
  for (const mainBlocks of [[], ["b99"]]) {
    const result = validatePageCard({ ...base, mainBlocks, keyPoints: [{ point: "Audit trails record every change.", blocks: [audit] }] }, input, page, "blog_post");
    assert.equal(result.rejection, null);
    assert.equal(result.card!.mainBlockIds.length, 1);
  }
  assert.equal(validatePageCard({ ...base, mainBlocks: [], keyPoints: [{ point: "Nothing real.", blocks: ["b99"] }] }, input, page, "blog_post").rejection, "NO_SUPPORTED_KEY_POINTS");
});
