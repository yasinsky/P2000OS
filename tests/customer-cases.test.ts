import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { directoryTargets, rankDirectories, readDirectory, scoreDirectory } from "../lib/competitive-intelligence/discovery/customer-cases";
import { confirmCustomerCases, proposeCustomerCases, type CasesConfirmDeps, type CasesDeps } from "../lib/competitive-intelligence/discovery/customer-cases-flow";
import { runMaintenance, type MaintenanceDeps } from "../lib/competitive-intelligence/discovery/maintenance";

const HOME = `<html><body><nav><a href="/customers">Customers</a><a href="/pricing">Pricing</a><a href="/blog">Blog</a></nav></body></html>`;
const DIRECTORY = `<html><head><link rel="next" href="/customers?page=2"></head><body>
<a href="/customers">All customers</a>
<a href="/customers/acme-bank">Acme Bank cuts its close from 12 days to 5</a>
<a href="/customers/globex">Read more</a>
<a href="/customers/initech">Initech standardises reporting across 14 entities</a>
<a href="/customers/page/2">Next</a><a href="/customers?tag=bank">Banks</a>
<a href="/pricing">Pricing</a><a href="https://other.example/customers/x">Elsewhere</a></body></html>`;
const THIN = `<html><body><a href="/stories/one">One story</a><a href="/stories/two">Two stories</a></body></html>`;

test("a directory lists one link per story, drops navigation, filters and other sites, and notes that it continues", () => {
  const reading = readDirectory(DIRECTORY, "https://vicosight.com/customers");
  assert.deepEqual(reading.stories.map((story) => story.url), ["https://vicosight.com/customers/acme-bank", "https://vicosight.com/customers/globex", "https://vicosight.com/customers/initech"]);
  assert.equal(reading.stories[1]!.title, "Globex", "a bare 'Read more' takes its title from the address");
  assert.equal(reading.paginated, true);
});

test("targets come from the navigation first, then the conventional directories", () => {
  const targets = directoryTargets("https://vicosight.com/", HOME);
  assert.equal(targets[0], "https://vicosight.com/customers");
  assert.ok(targets.includes("https://vicosight.com/case-studies"));
  assert.equal(targets.some((url) => /pricing|blog/.test(url)), false);
});

const context = { companyName: "Vicosight", websiteUrl: "https://vicosight.com/", existingUrls: new Set<string>() };

test("a page with fewer than three stories is a testimonial strip, not a directory; an already monitored one is skipped", () => {
  assert.equal(scoreDirectory(readDirectory(THIN, "https://vicosight.com/stories"), context), null);
  const reading = readDirectory(DIRECTORY, "https://vicosight.com/customers");
  assert.ok(scoreDirectory(reading, context));
  assert.equal(scoreDirectory(reading, { ...context, existingUrls: new Set(["https://www.vicosight.com/customers/"]) }), null);
});

test("directories rank by story count and plain naming, off-domain ones last, and a duplicate of the same list is dropped", () => {
  const many = Array.from({ length: 12 }, (_, index) => `<a href="/case-studies/c${index}">Customer ${index} story</a>`).join("");
  const a = scoreDirectory(readDirectory(`<html>${many}</html>`, "https://vicosight.com/case-studies"), context)!;
  const b = scoreDirectory(readDirectory(DIRECTORY, "https://vicosight.com/customers"), context)!;
  const off = scoreDirectory(readDirectory(DIRECTORY, "https://vicosight.helpdocs.io/customers"), context)!;
  assert.equal(off.tier, "C");
  const ranked = rankDirectories([off, b, a, { ...b, url: "https://vicosight.com/clients" }]);
  assert.equal(ranked[0]!.url, "https://vicosight.com/case-studies");
  assert.equal(ranked.filter((candidate) => candidate.url.startsWith("https://vicosight.com/") && candidate.samples[0] === b.samples[0]).length, 1, "the same list under another address on the same site is one candidate");
  assert.ok(ranked.length <= 3);
});

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('vico', 'Vicosight', 'vico', 'competitor', 'active', 'https://vicosight.com/', '[]', '[]', 'x', 'x')`).run();
  return { mf, repository: new D1DiscoveryRepository(db) };
}

let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 2, 9, 0, tick++)).toISOString();
const pages: Record<string, string> = { "https://vicosight.com/": HOME, "https://vicosight.com/customers": DIRECTORY };

function casesDeps(repository: D1DiscoveryRepository, overrides: Partial<CasesDeps> = {}): CasesDeps {
  return {
    repository, now, existingCanonicalUrls: new Set(), company: { id: "vico", name: "Vicosight", websiteUrl: "https://vicosight.com/", status: "active" },
    readHtml: async (url) => (pages[url] ? { html: pages[url]!, finalUrl: url } : null), ...overrides,
  };
}

test("propose reads the directories, reports how many stories each lists, and is not re-run when reopened", async () => {
  const { mf, repository } = await open();
  try {
    let reads = 0;
    const deps = casesDeps(repository, { readHtml: async (url) => { reads++; return pages[url] ? { html: pages[url]!, finalUrl: url } : null; } });
    const result = await proposeCustomerCases(deps, { origin: "on_demand" });
    assert.equal(result.workstream.state, "awaiting_confirm");
    assert.equal(result.candidates.length, 1);
    assert.equal(result.candidates[0]!.url, "https://vicosight.com/customers");
    assert.equal(result.candidates[0]!.stories, 3);
    assert.equal(result.candidates[0]!.paginated, true);
    assert.equal(result.candidates[0]!.samples[0], "Acme Bank cuts its close from 12 days to 5");
    const spent = reads;
    assert.equal((await proposeCustomerCases(deps, { origin: "on_demand" })).reused, true);
    assert.equal(reads, spent);
  } finally { await mf.dispose(); }
});

test("search hits on the company's own domain add directories to read; nothing found is a waiting, valid outcome", async () => {
  const { mf, repository } = await open();
  try {
    const found = await proposeCustomerCases(casesDeps(repository, {
      readHtml: async (url) => (url === "https://vicosight.com/success-stories" ? { html: DIRECTORY.replaceAll("/customers", "/success-stories"), finalUrl: url } : null),
      search: async () => [{ url: "https://vicosight.com/success-stories/acme-bank" }],
    }), { origin: "on_demand" });
    assert.deepEqual(found.candidates.map((candidate) => candidate.url), ["https://vicosight.com/success-stories"]);

    const empty = await proposeCustomerCases(casesDeps(repository, { readHtml: async () => null }), { origin: "on_demand", refresh: true });
    assert.equal(empty.candidates.length, 0);
    assert.equal(empty.workstream.state, "awaiting_confirm");
  } finally { await mf.dispose(); }
});

test("confirm monitors the directory monthly as a listing source, collects the first stories, and closes the lane as monitored", async () => {
  const { mf, repository } = await open();
  try {
    const { workstream } = await proposeCustomerCases(casesDeps(repository), { origin: "on_demand" });
    const created: Array<{ url: string; cadenceHours: number }> = [];
    const deps: CasesConfirmDeps = {
      repository, now, findSource: async () => null,
      createSource: async (input) => { created.push(input); return { id: "src-1", url: input.url, label: input.label }; },
      noteSource: async () => undefined,
      firstCollect: async () => ({ captured: 3, note: null }),
    };
    const done = await confirmCustomerCases(deps, { workstreamId: workstream.id, url: "https://vicosight.com/customers" });
    assert.equal(done.state, "monitoring");
    assert.equal(created[0]!.cadenceHours, 720);
    assert.equal((done.chosen[0] as { firstCollected: number }).firstCollected, 3);
    await assert.rejects(confirmCustomerCases(deps, { workstreamId: workstream.id, url: "https://vicosight.com/customers" }), /not waiting/);
  } finally { await mf.dispose(); }
});

test("upkeep collects the next stories for a monitored directory once a month, and flags it when its source is gone", async () => {
  const { mf, repository } = await open();
  try {
    const { workstream } = await repository.ensure({ companyId: "vico", lane: "customer_cases", origin: "on_demand", now: "2026-10-01T00:00:00.000Z" });
    await repository.transition(workstream.id, "propose", { now: "2026-10-01T00:00:00.000Z" });
    await repository.transition(workstream.id, "confirm_monitor", { now: "2026-10-01T00:00:00.000Z", chosen: [{ sourceId: "src-1" }] });
    const collected: string[] = [];
    const deps: MaintenanceDeps = {
      repository, now: () => "2026-12-02T05:00:00.000Z",
      sourceState: async () => ({ enabled: true, monitoringState: "monitor" }),
      recheckDownloads: async () => ({ proposed: 0 }),
      collectStories: async (item) => { collected.push(item.id); return { captured: 4 }; },
    };
    const first = await runMaintenance(deps);
    assert.equal(first.collected, 4);
    assert.deepEqual(collected, [workstream.id]);
    const second = await runMaintenance({ ...deps, now: () => "2026-12-05T05:00:00.000Z" });
    assert.equal(second.collected, 0, "looked at three days ago");
    const gone = await runMaintenance({ ...deps, now: () => "2026-12-06T05:00:00.000Z", sourceState: async () => null });
    assert.equal(gone.staleSource, 1);
    assert.equal((await repository.get(workstream.id))?.state, "stale");
  } finally { await mf.dispose(); }
});

test("a directory the company already monitors is adopted instead of reported as not found", async () => {
  const { mf, repository } = await open();
  try {
    const result = await proposeCustomerCases(casesDeps(repository, {
      existingCanonicalUrls: new Set(["https://vicosight.com/customers"]),
      existingSourceAt: async (url) => (url === "https://vicosight.com/customers" ? { id: "src-9", url, label: "Customers" } : null),
    }), { origin: "on_demand" });
    assert.equal(result.adopted, true);
    assert.equal(result.workstream.state, "monitoring");
    assert.equal((result.workstream.chosen[0] as { sourceId: string }).sourceId, "src-9");
    assert.equal((result.workstream.chosen[0] as { stories: number }).stories, 3);

    // Without an existing source the same page is simply found.
    const fresh = await proposeCustomerCases(casesDeps(repository), { origin: "on_demand", refresh: true });
    assert.equal(fresh.adopted, undefined);
  } finally { await mf.dispose(); }
});
