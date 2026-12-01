import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { coverageRows, coverageSummary, dueForRecheck, runMaintenance, type MaintenanceDeps } from "../lib/competitive-intelligence/discovery/maintenance";
import { proposeGatedDownloads, MONTHLY_MIN_SCORE, type GatedDeps } from "../lib/competitive-intelligence/discovery/gated-downloads-flow";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  for (const [id, name] of [["a", "Acme"], ["b", "Beta"], ["c", "Gamma"], ["d", "Delta"]]) {
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES (?, ?, ?, 'competitor', 'active', ?, '[]', '[]', 'x', 'x')`).bind(id, name, id, `https://${id}.example/`).run();
  }
  return { mf, repository: new D1DiscoveryRepository(db) };
}

const NOW = "2026-12-01T05:00:00.000Z";
const daysAgo = (days: number) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();

async function seed(repository: D1DiscoveryRepository, companyId: string, lane: "release_notes" | "gated_downloads", path: Array<[Parameters<D1DiscoveryRepository["transition"]>[1], Record<string, unknown>]>, at: string) {
  const { workstream } = await repository.ensure({ companyId, lane, origin: "on_demand", now: at });
  for (const [action, extra] of path) await repository.transition(workstream.id, action, { now: at, ...extra });
  return repository.get(workstream.id) as Promise<NonNullable<Awaited<ReturnType<D1DiscoveryRepository["get"]>>>>;
}

function deps(repository: D1DiscoveryRepository, overrides: Partial<MaintenanceDeps> = {}) {
  const rechecked: string[] = [];
  const value: MaintenanceDeps = {
    repository, now: () => NOW,
    sourceState: async () => ({ enabled: true, monitoringState: "monitor" }),
    recheckDownloads: async (workstream) => { rechecked.push(workstream.companyId); return { proposed: 1 }; },
    ...overrides,
  };
  return { value, rechecked };
}

test("a manual step waiting over 30 days is flagged once as out of date, with the reason", async () => {
  const { mf, repository } = await open();
  try {
    const old = await seed(repository, "a", "gated_downloads", [["propose", {}], ["confirm_manual", { chosen: [] }]], daysAgo(40));
    const fresh = await seed(repository, "b", "gated_downloads", [["propose", {}], ["confirm_manual", { chosen: [] }]], daysAgo(5));
    const summary = await runMaintenance(deps(repository).value);
    assert.equal(summary.staleManual, 1);
    assert.equal((await repository.get(old.id))?.state, "stale");
    assert.equal((await repository.get(fresh.id))?.state, "awaiting_manual");
    assert.match(String((await repository.latestDetail(old.id, "mark_stale"))?.reason), /30 days/);
    assert.equal((await runMaintenance(deps(repository).value)).staleManual, 0, "a stale workstream is not flagged again");
  } finally { await mf.dispose(); }
});

test("a release-notes source that was removed or turned off makes the lane out of date; a healthy one is left alone", async () => {
  const { mf, repository } = await open();
  try {
    const path: Array<[Parameters<D1DiscoveryRepository["transition"]>[1], Record<string, unknown>]> = [["propose", {}], ["confirm_monitor", { chosen: [{ sourceId: "src-gone" }] }]];
    const gone = await seed(repository, "a", "release_notes", path, daysAgo(10));
    const off = await seed(repository, "b", "release_notes", [["propose", {}], ["confirm_monitor", { chosen: [{ sourceId: "src-off" }] }]], daysAgo(10));
    const fine = await seed(repository, "c", "release_notes", [["propose", {}], ["confirm_monitor", { chosen: [{ sourceId: "src-ok" }] }]], daysAgo(10));
    const states: Record<string, { enabled: boolean; monitoringState: string } | null> = { "src-gone": null, "src-off": { enabled: false, monitoringState: "monitor" }, "src-ok": { enabled: true, monitoringState: "monitor" } };
    const summary = await runMaintenance(deps(repository, { sourceState: async (id) => states[id] ?? null }).value);
    assert.equal(summary.staleSource, 2);
    assert.equal((await repository.get(gone.id))?.state, "stale");
    assert.equal((await repository.get(off.id))?.state, "stale");
    assert.equal((await repository.get(fine.id))?.state, "monitoring");
    assert.match(String((await repository.latestDetail(off.id, "mark_stale"))?.reason), /turned off/);
  } finally { await mf.dispose(); }
});

test("snoozes that ran out come back for a decision", async () => {
  const { mf, repository } = await open();
  try {
    const snoozed = await seed(repository, "a", "gated_downloads", [["propose", {}], ["snooze", {}]], daysAgo(45));
    const summary = await runMaintenance(deps(repository).value);
    assert.equal(summary.woken, 1);
    assert.equal((await repository.get(snoozed.id))?.state, "awaiting_confirm");
  } finally { await mf.dispose(); }
});

test("only finished downloads lanes not looked at for a month are rechecked, two per run, oldest first", async () => {
  const { mf, repository } = await open();
  try {
    const done = (companyId: string, at: string) => seed(repository, companyId, "gated_downloads", [["propose", {}], ["confirm_manual", { chosen: [{ url: "u", status: "saved" }] }], ["mail_arrived", {}], ["complete", {}]], at);
    await done("a", daysAgo(90));
    await done("b", daysAgo(60));
    await done("c", daysAgo(40));
    const recent = await done("d", daysAgo(3));
    const { value, rechecked } = deps(repository);
    const summary = await runMaintenance(value);
    assert.deepEqual(rechecked, ["a", "b"], "oldest first, at most two");
    assert.equal(summary.rechecked, 2);
    assert.equal(summary.proposed, 2);
    assert.equal((await repository.get(recent.id))?.state, "done");

  } finally { await mf.dispose(); }
});

test("a downloads lane the person left out is never rechecked, however old", async () => {
  const { mf, repository } = await open();
  try {
    const left = await seed(repository, "a", "gated_downloads", [["propose", {}], ["dismiss", { dismissedReason: "excluded_by_user" }]], daysAgo(300));
    const { value, rechecked } = deps(repository);
    await runMaintenance(value);
    assert.deepEqual(rechecked, []);
    assert.equal((await repository.get(left.id))?.state, "dismissed");
  } finally { await mf.dispose(); }
});

test("a lane looked at recently is not due, whatever its age", async () => {
  const { mf, repository } = await open();
  try {
    const item = await seed(repository, "a", "gated_downloads", [["propose", {}], ["confirm_manual", { chosen: [{ url: "u", status: "saved" }] }], ["mail_arrived", {}], ["complete", {}]], daysAgo(90));
    assert.equal(dueForRecheck([item], new Map([[item.id, daysAgo(5)]]), NOW).length, 0);
    assert.equal(dueForRecheck([item], new Map([[item.id, daysAgo(31)]]), NOW).length, 1);
  } finally { await mf.dispose(); }
});

const HOME = `<html><body><a href="/resources">Resources</a></body></html>`;
const RESOURCES = `<ul><li><a href="/resources/ebook-old">Get the e-book: Old guide</a></li><li><a href="/resources/ebook-new">Get the e-book: Faster close in 2026</a></li></ul>`;
const GATED = (title: string) => `<html><head><title>${title}</title></head><body><h1>${title}</h1><form><input type="email" name="email"></form></body></html>`;

test("the monthly look proposes only strong new downloads, never the ones already chosen, and stays quiet otherwise", async () => {
  const { mf, repository } = await open();
  try {
    const chosen = [{ url: "https://a.example/resources/ebook-old", landingUrl: "https://a.example/resources/ebook-old", title: "Old guide", assetType: "ebook", gate: "form", status: "saved" }];
    const finished = await seed(repository, "a", "gated_downloads", [["propose", {}], ["confirm_manual", { chosen }], ["mail_arrived", {}], ["complete", {}]], daysAgo(60));
    const pages: Record<string, string> = {
      "https://a.example/": HOME, "https://a.example/resources": RESOURCES,
      "https://a.example/resources/ebook-old": GATED("Old guide"), "https://a.example/resources/ebook-new": GATED("Faster close in 2026"),
    };
    const base: GatedDeps = {
      repository, company: { id: "a", name: "Acme", websiteUrl: "https://a.example/", status: "active" }, now: () => NOW,
      readHtml: async (url) => (pages[url] ? { html: pages[url]!, finalUrl: url } : null),
    };
    const found = await proposeGatedDownloads(base, { origin: "monthly", refresh: true, onlyNew: true });
    assert.equal(found.workstream.state, "awaiting_confirm");
    assert.deepEqual(found.candidates.map((asset) => asset.url), ["https://a.example/resources/ebook-new"]);
    assert.ok(found.candidates[0]!.score >= MONTHLY_MIN_SCORE);
    assert.equal((await repository.get(finished.id))?.origin, "on_demand", "the lane keeps its origin; the event records the monthly look");

    // Nothing new: the same site again, with the new one already decided, changes nothing but leaves a trace.
    const quietSeed = await seed(repository, "b", "gated_downloads", [["propose", {}], ["confirm_manual", { chosen: [{ url: "https://a.example/resources/ebook-old", landingUrl: "https://a.example/resources/ebook-old", title: "Old guide", assetType: "ebook", gate: "form", status: "saved" }, { url: "https://a.example/resources/ebook-new", landingUrl: "https://a.example/resources/ebook-new", title: "Faster close in 2026", assetType: "ebook", gate: "form", status: "saved" }] }], ["mail_arrived", {}], ["complete", {}]], daysAgo(60));
    const quiet = await proposeGatedDownloads({ ...base, company: { id: "b", name: "Beta", websiteUrl: "https://a.example/", status: "active" } }, { origin: "monthly", refresh: true, onlyNew: true });
    assert.equal(quiet.workstream.state, "done");
    assert.equal(quiet.candidates.length, 0);
    assert.ok(await repository.lastEventAt(quietSeed.id, ["monthly_checked"]));
  } finally { await mf.dispose(); }
});

test("coverage counts a lane as decided when it is monitored, finished or left out on purpose", () => {
  const companies = [{ id: "a", name: "Acme", hasWebsite: true }, { id: "b", name: "Beta", hasWebsite: true }, { id: "c", name: "NoSite", hasWebsite: false }];
  const make = (companyId: string, lane: "release_notes" | "gated_downloads", state: string, extra: Record<string, unknown> = {}) =>
    ({ id: `${companyId}-${lane}`, companyId, lane, state, dismissedReason: null, updatedAt: "2026-11-20T10:00:00.000Z", chosen: [], ...extra }) as never;
  const rows = coverageRows(companies, [
    make("a", "release_notes", "monitoring", { chosen: [{ url: "https://a.example/changelog" }] }),
    make("a", "gated_downloads", "dismissed", { dismissedReason: "not_published" }),
    make("b", "release_notes", "awaiting_confirm"),
  ]);
  assert.deepEqual(coverageSummary(rows), { covered: 2, total: 6 });
  assert.deepEqual(rows[0]!.lanes.map((cell) => cell.lane), ["release_notes", "customer_cases", "gated_downloads"]);
  assert.equal(rows[1]!.lanes[2]!.state, null);
  assert.equal(rows[1]!.lanes[2]!.workstreamId, null);
  // What the panel needs to explain and reopen a decision.
  assert.equal(rows[0]!.lanes[0]!.monitoredUrl, "https://a.example/changelog");
  assert.equal(rows[0]!.lanes[2]!.dismissedReason, "not_published");
  assert.equal(rows[0]!.lanes[2]!.workstreamId, "a-gated_downloads");
  assert.equal(rows[1]!.lanes[0]!.monitoredUrl, null, "only a monitored lane shows an address");
});

test("a company that already monitors its release notes counts as covered, unless discovery has decided otherwise", () => {
  const companies = [{ id: "a", name: "Acme", hasWebsite: true }, { id: "b", name: "Beta", hasWebsite: true }, { id: "c", name: "Gamma", hasWebsite: true }];
  const existing = new Map([["a", { url: "https://a.example/changelog", updatedAt: "2026-11-01T00:00:00Z" }], ["b", { url: "https://b.example/changelog", updatedAt: "2026-11-01T00:00:00Z" }]]);
  const decided = { id: "b-rn", companyId: "b", lane: "release_notes", state: "dismissed", dismissedReason: "excluded_by_user", updatedAt: "2026-12-01T00:00:00Z", chosen: [] } as never;
  const rows = coverageRows(companies, [decided], existing);
  const cell = (row: number) => rows[row]!.lanes[0]!;
  assert.equal(cell(0).state, "monitoring");
  assert.equal(cell(0).derived, true);
  assert.equal(cell(0).monitoredUrl, "https://a.example/changelog");
  assert.equal(cell(1).state, "dismissed", "a person's decision wins over the existing source");
  assert.equal(cell(1).derived, false);
  assert.equal(cell(2).state, null);
  assert.deepEqual(coverageSummary(rows), { covered: 2, total: 9 });
});
