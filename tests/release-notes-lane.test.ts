import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { rankReleaseNotes, releaseNotesQueries, sectionUrl } from "../lib/competitive-intelligence/discovery/release-notes-lane";
import { D1LookalikeStore } from "../lib/competitive-intelligence/lookalikes";
import { deriveVocabulary } from "../lib/competitive-intelligence/company-vocabulary";
import { assessSourceIdentity } from "../lib/competitive-intelligence/source-discovery";
import { confirmReleaseNotes, decideLookalike, proposeReleaseNotes, type ConfirmDeps, type ReleaseNotesDeps } from "../lib/competitive-intelligence/discovery/release-notes-flow";

const ctx = { companyName: "Vicosight", websiteUrl: "https://www.vicosight.com/", existingUrls: new Set<string>() };
const hit = (url: string, title = "", snippet = "", origin: "search" | "conventional" = "search") => ({ url, title, snippet, origin });

test("queries include the plain 'Company release notes' search", () => {
  assert.equal(releaseNotesQueries("Vicosight")[0], '"Vicosight" release notes');
});

test("a post collapses to its section", () => {
  assert.equal(sectionUrl("https://vicosight.com/docs/release-notes/2026-05?x=1#top"), "https://vicosight.com/docs/release-notes");
  assert.equal(sectionUrl("https://vicosight.com/blog/"), "https://vicosight.com/blog");
});

test("own-domain release notes outrank third parties, and review sites and blog posts are dropped", () => {
  const ranked = rankReleaseNotes([
    hit("https://www.g2.com/products/vicosight/reviews", "Vicosight Release Notes", "Vicosight"),
    hit("https://vicosight.com/blog/our-year", "Our year at Vicosight", "Vicosight"),
    hit("https://vicosight.com/release-notes/2026-04", "Vicosight Release Notes April", "Vicosight"),
    hit("https://vicosight.com/release-notes/2026-05", "Vicosight Release Notes May", "Vicosight"),
    hit("https://updates.otherhost.io/changelog", "Changelog", "Some other thing"),
  ], ctx);
  assert.deepEqual(ranked.map((c) => c.url), ["https://vicosight.com/release-notes"]);
  assert.equal(ranked[0]!.tier, "A");
});

test("an off-domain page that names the company is kept but ranked below the own-domain one; already monitored is skipped", () => {
  const ranked = rankReleaseNotes([
    hit("https://vicosight.com/changelog", "Changelog | Vicosight", "Vicosight"),
    hit("https://vicosight.helpscoutdocs.com/release-notes", "Vicosight release notes", "Vicosight updates"),
  ], ctx);
  assert.equal(ranked[0]!.url, "https://vicosight.com/changelog");
  assert.equal(ranked[1]!.tier, "C");
  const skipped = rankReleaseNotes([hit("https://vicosight.com/changelog", "Changelog | Vicosight", "Vicosight")], { ...ctx, existingUrls: new Set(["https://vicosight.com/changelog/"]) });
  assert.equal(skipped.length, 0);
});

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('vico', 'Vicosight', 'vico', 'competitor', 'active', 'https://www.vicosight.com/', '[]', '[]', 'x', 'x')`).run();
  return { mf, repository: new D1DiscoveryRepository(db) };
}

const company = { id: "vico", name: "Vicosight", websiteUrl: "https://www.vicosight.com/", status: "active" as const };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 1, 10, 0, tick++)).toISOString();

test("propose searches, checks identity, parks the workstream for confirmation, and is not re-run on reopen", async () => {
  const { mf, repository } = await open();
  try {
    let searches = 0;
    const deps: ReleaseNotesDeps = {
      repository, company, existingCanonicalUrls: new Set(), now,
      search: async ({ domain }) => { searches++; return domain ? [{ url: "https://vicosight.com/release-notes/2026-05", title: "Vicosight Release Notes" }] : []; },
      readPage: async (url) => ({ title: "Vicosight Release Notes", text: "Vicosight shipped new features", finalUrl: url }),
    };
    const first = await proposeReleaseNotes(deps, { origin: "on_demand" });
    assert.equal(first.workstream.state, "awaiting_confirm");
    assert.equal(first.candidates[0]!.url, "https://vicosight.com/release-notes");
    assert.equal(first.candidates[0]!.identity, "confirmed");
    const before = searches;
    const again = await proposeReleaseNotes(deps, { origin: "on_demand" });
    assert.equal(again.reused, true);
    assert.equal(searches, before);
  } finally { await mf.dispose(); }
});

test("without a search provider it probes conventional addresses; no result is a valid, waiting outcome", async () => {
  const { mf, repository } = await open();
  try {
    const found = await proposeReleaseNotes({
      repository, company, existingCanonicalUrls: new Set(), now,
      readPage: async (url) => (url.endsWith("/release-notes") ? { title: "Release notes | Vicosight", text: "Vicosight", finalUrl: url } : null),
    }, { origin: "onboarding" });
    assert.deepEqual(found.candidates.map((c) => c.url), ["https://www.vicosight.com/release-notes"]);
    assert.equal(found.candidates[0]!.origin, "conventional");

    const none = await proposeReleaseNotes({ repository, company: { ...company, id: "vico" }, existingCanonicalUrls: new Set(), now, readPage: async () => null }, { origin: "on_demand", refresh: true });
    assert.equal(none.candidates.length, 0);
    assert.equal(none.workstream.state, "awaiting_confirm");
  } finally { await mf.dispose(); }
});

test("a page about another organisation is kept apart as a look-alike, not offered", async () => {
  const { mf, repository } = await open();
  try {
    const result = await proposeReleaseNotes({
      repository, company, existingCanonicalUrls: new Set(), now,
      search: async () => [{ url: "https://vicosight.helpscoutdocs.com/release-notes", title: "Vicosight release notes", snippet: "Vicosight" }],
      // Probing the company's own site finds nothing; the off-domain page is about something else.
      readPage: async (url) => (url.includes("helpscoutdocs") ? { title: "Unrelated", text: "A page about gardening tools, nothing else", finalUrl: url } : null),
    }, { origin: "on_demand" });
    assert.deepEqual(result.candidates.map((c) => c.identity), ["lookalike"]);
    assert.equal(result.workstream.state, "awaiting_confirm");
  } finally { await mf.dispose(); }
});

function memory(store: D1LookalikeStore, companyId: string): NonNullable<ReleaseNotesDeps["lookalikes"]> {
  return {
    list: async () => (await store.list(companyId)).map((row) => ({ url: row.url, host: row.host, reason: row.reason })),
    remember: (input) => store.remember({ companyId, ...input, now: now() }),
    forget: (url) => store.forget(companyId, url),
  };
}

test("a look-alike is remembered: the next search neither offers nor reads that site, and a person can take it back", async () => {
  const { mf, repository } = await open();
  try {
    const store = new D1LookalikeStore((repository as unknown as { db: D1Database }).db);
    const reads: string[] = [];
    const deps: ReleaseNotesDeps = {
      repository, company, existingCanonicalUrls: new Set(), now, lookalikes: memory(store, "vico"),
      search: async () => [{ url: "https://vicosight.example.org/release-notes", title: "Vicosight release notes", snippet: "Vicosight" }],
      readPage: async (url) => { reads.push(url); return url.includes("example.org") ? { title: "Vicosight", text: "A page about gardening tools, nothing else", finalUrl: url } : null; },
    };
    const first = await proposeReleaseNotes(deps, { origin: "on_demand" });
    assert.deepEqual(first.candidates.map((c) => [c.identity, Boolean(c.remembered)]), [["lookalike", false]]);
    assert.equal((await store.list("vico")).length, 1);

    reads.length = 0;
    const second = await proposeReleaseNotes(deps, { origin: "on_demand", refresh: true });
    assert.equal(reads.some((url) => url.includes("example.org")), false, "a remembered site is not read again");
    assert.deepEqual(second.candidates.map((c) => [c.identity, Boolean(c.remembered)]), [["lookalike", true]]);

    const restored = await decideLookalike({ repository, lookalikes: memory(store, "vico"), now }, { workstreamId: second.workstream.id, url: "https://vicosight.example.org/release-notes", action: "restore" });
    assert.equal((restored.proposal as Array<{ identity: string }>)[0]!.identity, "ambiguous");
    assert.equal((await store.list("vico")).length, 0);
    const rejected = await decideLookalike({ repository, lookalikes: memory(store, "vico"), now }, { workstreamId: second.workstream.id, url: "https://vicosight.example.org/release-notes", action: "reject" });
    assert.equal((rejected.proposal as Array<{ identity: string }>)[0]!.identity, "lookalike");
    assert.equal((await store.list("vico"))[0]!.decidedBy, "person");
    // An automatic decision never replaces a person's.
    await store.remember({ companyId: "vico", url: "https://example.org/x", reason: "auto again", decidedBy: "auto", now: now() });
    assert.equal((await store.list("vico"))[0]!.decidedBy, "person");
  } finally { await mf.dispose(); }
});

test("the field terms come from the company's own site, so a non-finance company is judged by its own words", async () => {
  const pages = [{ title: "Tangelo: food access software", text: "Tangelo helps food banks and pantries. Food access for families. Food bank clients book pantry visits. Food access reporting for food banks." }];
  const vocabulary = deriveVocabulary(pages, ["Tangelo", "Tangelo Software"]);
  assert.ok(vocabulary.includes("food banks") && vocabulary.includes("food access"), vocabulary.join(", "));
  assert.equal(vocabulary.includes("tangelo"), false, "the company's own name says nothing about its field");
  const base = { companyName: "Tangelo", aliases: [], tier: "C" as const, linkedFromOfficial: false, reciprocal: false };
  const quantum = assessSourceIdentity({ ...base, title: "Tangelo release notes", text: "Tangelo quantum chemistry library release", vocabulary });
  assert.equal(quantum.verdict, "rejected");
  const ours = assessSourceIdentity({ ...base, title: "Tangelo release notes", text: "Tangelo food banks food access update", vocabulary });
  assert.equal(ours.verdict, "ambiguous");
  // No terms known at all: a name match is for a person to judge, not rejected.
  assert.equal(assessSourceIdentity({ ...base, title: "Tangelo release notes", text: "Tangelo anything", vocabulary: [] }).verdict, "ambiguous");
});

test("confirm registers a monthly source once, accepts an already-monitored address, and closes the lane", async () => {
  const { mf, repository } = await open();
  try {
    const { workstream } = await proposeReleaseNotes({
      repository, company, existingCanonicalUrls: new Set(), now,
      search: async () => [{ url: "https://vicosight.com/changelog", title: "Vicosight Changelog" }],
      readPage: async (url) => ({ title: "Vicosight Changelog", text: "Vicosight", finalUrl: url }),
    }, { origin: "on_demand" });
    const created: Array<{ url: string; cadenceHours: number }> = [];
    const notes: string[] = [];
    const deps: ConfirmDeps = {
      repository, now,
      findSource: async () => null,
      createSource: async (input) => { created.push(input); return { id: "src1", url: input.url, label: input.label }; },
      noteSource: async (_id, note) => { notes.push(note); },
    };
    const done = await confirmReleaseNotes(deps, { workstreamId: workstream.id, url: "https://vicosight.com/changelog" });
    assert.equal(done.state, "monitoring");
    assert.equal(created[0]!.cadenceHours, 720);
    assert.match(notes[0]!, /Confirmed in content discovery/);
    assert.deepEqual((done.chosen[0] as { sourceId: string }).sourceId, "src1");
    await assert.rejects(confirmReleaseNotes(deps, { workstreamId: workstream.id, url: "https://vicosight.com/changelog" }), /not waiting/);
  } finally { await mf.dispose(); }
});

test("a company that already monitors its release notes is settled without a search, even from a waiting empty proposal", async () => {
  const { mf, repository } = await open();
  try {
    let searches = 0;
    const base = {
      repository, company, existingCanonicalUrls: new Set<string>(), now,
      search: async () => { searches++; return []; },
      readPage: async () => null,
    };
    // Discovery ran before the existing source was noticed: nothing found, waiting for a decision.
    const waiting = await proposeReleaseNotes(base, { origin: "on_demand" });
    assert.equal(waiting.workstream.state, "awaiting_confirm");
    const searchesBefore = searches;

    const adopted = await proposeReleaseNotes({ ...base, existingSource: async () => ({ id: "src-old", url: "https://vicosight.com/release-notes", label: "Release notes" }) }, { origin: "on_demand", refresh: true });
    assert.equal(adopted.adopted, true);
    assert.equal(adopted.workstream.state, "monitoring");
    assert.equal((adopted.workstream.chosen[0] as { sourceId: string; entered: string }).sourceId, "src-old");
    assert.equal((adopted.workstream.chosen[0] as { entered: string }).entered, "existing");
    assert.equal(searches, searchesBefore, "no search was spent");
  } finally { await mf.dispose(); }
});

test("release-notes pages the earlier scan already found are offered first, with no search spent unless asked", async () => {
  const { mf, repository } = await open();
  try {
    let searches = 0;
    const deps: ReleaseNotesDeps = {
      repository, company, existingCanonicalUrls: new Set(), now,
      knownHits: async () => [{ url: "https://vicosight.com/whats-new", title: "What's new in Vicosight" }, { url: "https://vicosight.com/product", title: "Product" }],
      search: async () => { searches++; return [{ url: "https://vicosight.com/release-notes/2026-05", title: "Vicosight Release Notes" }]; },
      readPage: async (url) => ({ title: "Vicosight release notes", text: "Vicosight shipped new features", finalUrl: url }),
    };
    const first = await proposeReleaseNotes(deps, { origin: "on_demand" });
    assert.equal(searches, 0, "a known page on the company's own site settles what to offer");
    assert.deepEqual(first.candidates.map((candidate) => candidate.url), ["https://vicosight.com/whats-new"]);
    assert.match(first.candidates[0]!.reasons.join(" "), /earlier scan/);

    const again = await proposeReleaseNotes(deps, { origin: "on_demand", refresh: true });
    assert.equal(searches, 2, "Search again does search");
    assert.ok(again.candidates.some((candidate) => candidate.url === "https://vicosight.com/release-notes"));
  } finally { await mf.dispose(); }
});

test("with nothing known, the search runs as before", async () => {
  const { mf, repository } = await open();
  try {
    let searches = 0;
    const result = await proposeReleaseNotes({
      repository, company, existingCanonicalUrls: new Set(), now, knownHits: async () => [],
      search: async () => { searches++; return [{ url: "https://vicosight.com/changelog", title: "Vicosight Changelog" }]; },
      readPage: async (url) => ({ title: "Vicosight Changelog", text: "Vicosight", finalUrl: url }),
    }, { origin: "on_demand" });
    assert.ok(searches > 0);
    assert.deepEqual(result.candidates.map((candidate) => candidate.url), ["https://vicosight.com/changelog"]);
  } finally { await mf.dispose(); }
});

import { isSinglePost } from "../lib/competitive-intelligence/discovery/release-notes-lane";

test("a single post is not a release-notes section, but sections, listings and versioned release pages are", () => {
  // Help-center articles and dated slugs are one post each.
  assert.equal(isSinglePost("https://support.workiva.com/hc/en-us/articles/38012551576084-Release-Notes-May-24-May-30-2025"), true);
  assert.equal(isSinglePost("https://vicosight.com/blog/release-notes-march-2026"), true);
  assert.equal(isSinglePost("https://vicosight.com/updates/2026-05"), true);
  assert.equal(isSinglePost("https://vicosight.com/help/articles/how-to-read-the-changelog"), true);
  // Sections and listings are what to monitor.
  assert.equal(isSinglePost("https://support.workiva.com/hc/en-us/sections/360012345678-Release-Notes"), false);
  assert.equal(isSinglePost("https://www.workiva.com/platform/whats-new"), false);
  assert.equal(isSinglePost("https://vicosight.com/release-notes"), false);
  assert.equal(isSinglePost("https://vicosight.com/changelog"), false);
  // A release page named for a version is not mistaken for a dated post.
  assert.equal(isSinglePost("https://lucanet.com/en/insights/company-news/lucanet-23-lts-new-features"), false);
});

test("ranking offers the section and drops the single article that sits beside it", () => {
  const ranked = rankReleaseNotes([
    hit("https://support.workiva.com/hc/en-us/sections/360012345678-Release-Notes", "Release Notes – Workiva Support Center", "Workiva release notes"),
    hit("https://support.workiva.com/hc/en-us/articles/38012551576084-Release-Notes-May-24-May-30-2025", "Release Notes May 24 - May 30, 2025", "Workiva platform release"),
    hit("https://vicosight.com/release-notes/2026-05", "Vicosight Release Notes May", "Vicosight"),
  ], { companyName: "Workiva", websiteUrl: "https://www.workiva.com/", existingUrls: new Set<string>() });
  assert.deepEqual(ranked.map((candidate) => candidate.url), ["https://support.workiva.com/hc/en-us/sections/360012345678-Release-Notes"]);
});

test("press and news releases are announcements, not release notes, even when they name the company", () => {
  const tangelo = { companyName: "Tangelo", websiteUrl: "https://tangelo.example/", existingUrls: new Set<string>() };
  const ranked = rankReleaseNotes([
    hit("https://www.prnewswire.com/news-releases/healthify-and-tangelo-establish-partnership-to-increase-access", "Healthify and Tangelo establish partnership", "Tangelo"),
    hit("https://investors.example.com/press-releases/detail/641/first-quarter-results", "Tangelo reports first quarter results", "Tangelo"),
    hit("https://tangelo.example/releases", "Tangelo releases", "Tangelo"),
  ], tangelo);
  assert.deepEqual(ranked.map((candidate) => candidate.url), ["https://tangelo.example/releases"]);
});
