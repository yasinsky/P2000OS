import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { decideGone, mentionsName, validateNamedThings, type NamedThing } from "../lib/competitive-intelligence/named-things";

const now = new Date("2026-11-30T20:00:00.000Z");
const DECK = "CtrlPrint product vision 2027\n2026/2027 Roadmap\nReview Accelerator\nProject Digital One Ecosystem\nReporting Intelligence";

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
  const repository = new D1CompetitiveIntelligenceRepository(db);
  await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self) VALUES ('vico', 'Vicosight', 'vico', 'competitor', 'https://vicosight.com/', '[]', '[]', 0)").run();
  const evidence = async (id: string, title: string, content: string, url: string | null, mediaType: string, retrievedAt: string) => {
    await db.prepare(`INSERT INTO ci_evidence (id, company_id, original_url, canonical_url, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES (?, 'vico', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, url, url, title, mediaType, retrievedAt, content, content, `${id}-o`, `${id}-n`).run();
  };
  return { mf, db, repository, evidence };
}

const router = (things: unknown[]) => ({ execute: async () => ({ status: "completed", taskId: "t", output: { things }, attempts: [{}], routing: { policyVersion: "p" } }) }) as never;
let counter = 0;
const id = () => `id-${++counter}`;

test("a name matches as whole words whatever separates them", () => {
  for (const text of ["Project Digital One Ecosystem", "digital-one", "DigitalOne", "Digital  One"]) assert.equal(mentionsName(text, "Digital One"), true, text);
  for (const text of ["digital ones", "a digital oneness", "Digital Two"]) assert.equal(mentionsName(text, "Digital One"), false, text);
});

test("a name is kept only when its excerpt is on the page and contains it", () => {
  const documents = [{ id: "e1", content: DECK }];
  const { findings, rejected } = validateNamedThings([
    { evidenceId: "e1", name: "Digital One", kind: "project", excerpt: "Project Digital One Ecosystem" },
    { evidenceId: "e1", name: "Review Accelerator", kind: "module", excerpt: "review accelerator" },
    { evidenceId: "e1", name: "Live Charts", kind: "module", excerpt: "Live Charts Workflow" },
    { evidenceId: "e1", name: "Vicosight", kind: "other", excerpt: "Vicosight" },
    { evidenceId: "e1", name: "reporting", kind: "other", excerpt: "Reporting Intelligence" },
    { evidenceId: "e1", name: "Ghost Suite", kind: "product", excerpt: "Ghost Suite 2030" },
    { evidenceId: "zz", name: "Digital One", kind: "project", excerpt: "Digital One" },
  ], documents, { name: "Vicosight" });
  assert.deepEqual(findings.map((item) => item.name), ["Digital One", "Review Accelerator"]);
  assert.deepEqual(rejected.map((item) => item.reason), ["excerpt_not_on_page", "company_name", "generic_word", "excerpt_not_on_page", "unknown_evidence"]);
});

test("a name no current page contains is gone; one seen again is not; few pages decide nothing", () => {
  const thing = (name: string, state: NamedThing["state"] = "tracked"): NamedThing => ({
    id: name, companyId: "c", name, normalizedName: name.toLowerCase(), kind: "project", state, firstSeenAt: "", lastSeenAt: "",
    mentions: [{ evidenceId: `${name}-e`, title: "Deck", url: null, mediaType: "text/plain", retrievedAt: "2026-11-30", excerpt: name }],
  });
  const pages = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, url: `https://x.test/${index}`, title: "Page", text: index === 3 ? "Our Live Charts add-on" : "Plain text" }));
  const decision = decideGone([thing("Digital One"), thing("Live Charts"), thing("Old Name", "flagged"), thing("Muted", "dismissed")], pages);
  assert.deepEqual(decision.gone.map((item) => item.thing.name), ["Digital One"]);
  assert.deepEqual(decision.seenAgain.map((item) => item.name), ["Live Charts"]);
  assert.equal(decideGone([thing("Digital One")], pages.slice(0, 3)).skipped, "too_few_pages");
});

test("an uploaded deck's name that the website never mentions is queued once, and only once", async () => {
  const { mf, db, repository, evidence } = await open();
  try {
    await evidence("deck", "Compliance-first workflow coming in 2027", DECK, null, "text/plain", "2026-11-30T19:06:00.000Z");
    for (let index = 0; index < 8; index += 1) await evidence(`page${index}`, `Page ${index}`, `Vicosight page ${index} about reporting.`, `https://vicosight.com/p${index}`, "text/html", "2026-11-20T05:00:00.000Z");
    const company = { id: "vico", name: "Vicosight" };

    // Nothing is read until a model is configured.
    const noModel = await loadNames().readNamedThings(repository.namedThings, { company, router: null, id });
    assert.equal(noModel.status, "model_unavailable");

    const finding = { evidenceId: "deck", name: "Digital One", kind: "project", excerpt: "Project Digital One Ecosystem" };
    let read = await loadNames().readNamedThings(repository.namedThings, { company, router: router([finding]), now: () => now, id });
    assert.equal(read.status, "read");
    assert.equal(read.names, 1);
    assert.equal(read.remaining, 4, "9 pages, 5 read");
    while (read.remaining) read = await loadNames().readNamedThings(repository.namedThings, { company, router: router([]), now: () => now, id });
    assert.equal((await loadNames().readNamedThings(repository.namedThings, { company, router: router([]), id })).status, "nothing_to_read");

    const first = await loadNames().queueGoneSignals(repository.namedThings, repository.signals, { company, now: () => now, id });
    assert.equal(first.status, "queued");
    assert.equal(first.queued, 1);
    const signal = await db.prepare("SELECT s.statement, s.state, s.claim_type AS claimType, e.evidence_id AS evidenceId, e.span_id AS spanId, e.excerpt FROM ci_signals s JOIN ci_signal_evidence e ON e.signal_id = s.id").first<Record<string, unknown>>();
    assert.equal(signal?.state, "proposed");
    assert.match(String(signal?.statement), /Vicosight mentions “Digital One” in “Compliance-first workflow coming in 2027” \(2026-11-30\), but no page on its website does/);
    assert.equal(signal?.evidenceId, "deck");
    assert.match(String(signal?.excerpt), /Digital One/);
    assert.equal((await db.prepare("SELECT state FROM ci_named_things WHERE normalized_name = 'digital one'").first<Record<string, unknown>>())?.state, "flagged");

    const again = await loadNames().queueGoneSignals(repository.namedThings, repository.signals, { company, now: () => now, id });
    assert.equal(again.status, "nothing_new");
    assert.equal(Number((await db.prepare("SELECT COUNT(*) AS n FROM ci_signals").first<Record<string, unknown>>())?.n), 1);

    // The name comes back on the website: it is tracked again and can be flagged by a later disappearance.
    await evidence("back", "Roadmap", "Digital One is launching.", "https://vicosight.com/roadmap", "text/html", "2026-12-02T05:00:00.000Z");
    const back = await loadNames().queueGoneSignals(repository.namedThings, repository.signals, { company, now: () => now, id });
    assert.equal(back.seenAgain, 1);
    assert.equal((await db.prepare("SELECT state FROM ci_named_things WHERE normalized_name = 'digital one'").first<Record<string, unknown>>())?.state, "tracked");
  } finally { await mf.dispose(); }
});

test("a name that was on a website page and is gone from its newest version says it no longer appears", async () => {
  const { mf, db, repository, evidence } = await open();
  try {
    await evidence("old", "Products", "Our suite includes Digital One for teams.", "https://vicosight.com/products", "text/html", "2026-10-15T05:00:00.000Z");
    await evidence("new", "Products", "Our suite includes Review and Integrate.", "https://vicosight.com/products", "text/html", "2026-11-20T05:00:00.000Z");
    for (let index = 0; index < 8; index += 1) await evidence(`page${index}`, `Page ${index}`, `Page ${index} text.`, `https://vicosight.com/p${index}`, "text/html", "2026-11-20T05:00:00.000Z");
    await db.prepare("INSERT INTO ci_named_things (id, company_id, name, normalized_name, kind, state, first_seen_at, last_seen_at) VALUES ('t1', 'vico', 'Digital One', 'digital one', 'product', 'tracked', '2026-10-15', '2026-10-15')").run();
    await db.prepare("INSERT INTO ci_named_thing_mentions (thing_id, evidence_id, excerpt, created_at) VALUES ('t1', 'old', 'Our suite includes Digital One for teams.', '2026-10-15')").run();
    const result = await loadNames().queueGoneSignals(repository.namedThings, repository.signals, { company: { id: "vico", name: "Vicosight" }, now: () => now, id });
    assert.equal(result.queued, 1);
    const signal = await db.prepare("SELECT statement FROM ci_signals").first<Record<string, unknown>>();
    assert.match(String(signal?.statement), /Vicosight no longer mentions “Digital One” on its website; it was last seen on “Products” \(2026-10-15\)/);
  } finally { await mf.dispose(); }
});

function loadNames() {
  return loadServerModule<typeof import("../lib/competitive-intelligence/named-things")>("lib/competitive-intelligence/named-things.ts", {});
}
