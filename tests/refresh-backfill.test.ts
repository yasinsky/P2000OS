import assert from "node:assert/strict";
import test from "node:test";
import { unboundFetch } from "../lib/ai-providers/provider-utils";
import { backfillCutoff, BACKFILL_PAGES_PER_RUN, selectBackfillEntries } from "../lib/competitive-intelligence/backfill";
import { AccessPolicy, captureWithLadder, MemoryHostLedger } from "../lib/competitive-intelligence/doc-discovery/access-policy";
import { classifyDiscoverySource } from "../lib/competitive-intelligence/profile-scan";
import { pickRecurringSources, refreshCompetitorSources, sectionRootOf } from "../lib/competitive-intelligence/refresh";
import type { SourceRegisterRow } from "../lib/competitive-intelligence/source-register";

const now = new Date("2026-11-15T10:00:00Z");

const row = (overrides: Partial<SourceRegisterRow>) => ({
  kind: "candidate", companyId: "c", companyStatus: "active", ownership: "official", sourceClass: "newsroom",
  accessMode: "collectable", monitoringState: "collect_once", url: "https://acme.com/news/post", ...overrides,
}) as SourceRegisterRow;

test("adopts section roots for competitors only, and respects decisions", () => {
  const picks = pickRecurringSources([
    row({}),
    row({ url: "https://acme.com/news/tag/annual" }),
    row({ url: "https://other.com/news", ownership: "third_party" }),
    row({ url: "https://acme.com/blog", sourceClass: "blog", monitoringState: "ignore" }),
    row({ url: "https://acme.com/about", sourceClass: "corporate_website" }),
    row({ url: "https://acme.com/changelog", sourceClass: "release_notes" }),
    row({ kind: "source", url: "https://acme.com/releases", sourceClass: "release_notes" }),
    row({ url: "https://acme.com/events/summit", sourceClass: "event_website", accessMode: "indexed_only" }),
    row({ url: "https://acme.com/careers", sourceClass: "careers", accessMode: "adapter_required" }),
    row({ url: "https://www.linkedin.com/company/acme", sourceClass: "linkedin", accessMode: "manual_required" }),
    row({ companyId: "regulator", url: "https://esma.eu/press-news" }),
  ], new Set(["c"]));
  assert.deepEqual(picks.map((pick) => pick.url).sort(), ["https://acme.com/events", "https://acme.com/news", "https://www.linkedin.com/company/acme"]);
});

test("an ignored source no longer blocks a better one in its class", () => {
  const picks = pickRecurringSources([
    row({ kind: "source", url: "https://acme.com/news/one-story", monitoringState: "ignore" }),
    row({ url: "https://acme.com/news/two" }),
  ], new Set(["c"]));
  assert.deepEqual(picks.map((pick) => pick.url), ["https://acme.com/news"]);
});

test("section roots come from the path, and single articles yield none", () => {
  assert.equal(sectionRootOf("https://vicosight.com/news/tag/annual-report", "newsroom"), "https://vicosight.com/news");
  assert.equal(sectionRootOf("https://www.lucanet.com/en/insights/company-news", "newsroom"), "https://www.lucanet.com/en/insights/company-news");
  assert.equal(sectionRootOf("https://support.workiva.com/hc/en-us/articles/4936-Release-Notes-May-11", "release_notes"), null);
  assert.equal(sectionRootOf("https://newsroom.acme.com/", "newsroom"), "https://newsroom.acme.com/");
  assert.equal(sectionRootOf("https://acme.com/blog", "linkedin"), null);
});

test("refresh needs a cap and scans competitors only through the given path", async () => {
  const db = (cap: number | null) => ({ prepare: (sql: string) => ({ bind: () => ({
    first: async () => sql.includes("FROM budgets") ? (cap == null ? null : { amountMicros: cap }) : { micros: 0 },
  }) }) }) as unknown as D1Database;
  const deps = { listCompetitorIds: async () => ["c"], loadRegister: async () => [row({})], adoptSource: async () => null, scanDueSources: async () => [{ status: "captured" }, { status: "unchanged" }] };
  assert.deepEqual(await refreshCompetitorSources({ ...deps, db: db(null) }, now), { status: "skipped", reason: "no_cap" });
  assert.deepEqual(await refreshCompetitorSources({ ...deps, db: db(10_000_000) }, now), { status: "completed", adopted: 1, checked: 2, captured: 1 });
});

test("backfill keeps dated pages under the source within 18 months, newest first", () => {
  assert.equal(backfillCutoff(now).toISOString().slice(0, 7), "2025-05");
  const entry = (path: string, publishedAt: string | null) => ({ url: `https://acme.com${path}`, title: null, publishedAt });
  const { total, pages } = selectBackfillEntries([
    entry("/news/old", "2024-01-01"), entry("/news/a", "2026-01-01"), entry("/news/b", "2026-06-01"),
    entry("/news/undated", null), entry("/news/stored", "2026-02-01"), entry("/about/x", "2026-02-01"),
    entry("/news/future", "2027-01-01"), entry("/news/a", "2026-01-01"),
  ], { sourceUrl: "https://acme.com/news", storedUrls: new Set(["https://acme.com/news/stored"]), now });
  assert.equal(total, 2);
  assert.deepEqual(pages.map((page) => page.url.split("/").pop()), ["b", "a"]);
  const many = Array.from({ length: 30 }, (_, index) => entry(`/news/${index}`, "2026-03-01"));
  assert.equal(selectBackfillEntries(many, { sourceUrl: "https://acme.com/news", storedUrls: new Set(), now }).pages.length, BACKFILL_PAGES_PER_RUN);
});

test("careers pages get their own class", () => {
  assert.equal(classifyDiscoverySource("https://acme.com/careers/engineer").sourceClass, "careers");
  assert.equal(classifyDiscoverySource("https://acme.com/about/jobs").sourceClass, "careers");
  assert.equal(classifyDiscoverySource("https://acme.com/blog/how-jobs-change").sourceClass, "blog");
});

test("the robots check is skipped only while a logged override is active", async () => {
  const events: string[] = [];
  let clock = 1_000;
  const policy = new AccessPolicy({ ledger: new MemoryHostLedger(), now: () => clock, sleep: async () => {}, onEscalation: (event) => { events.push(event.reason); } });
  const denied = () => Promise.reject(new Error("ROBOTS_BLOCKED"));
  const capture = () => captureWithLadder({ host: "a.com", policy, assertRobots: denied, attempt: async () => ({ httpStatus: 200, body: "ok" }) });
  await assert.rejects(capture(), /ROBOTS_BLOCKED/);
  await policy.setOverride("a.com", 2_000);
  assert.equal((await capture()).level, 0);
  assert.equal(events.length, 1);
  clock = 3_000;
  await assert.rejects(capture(), /ROBOTS_BLOCKED/, "an expired approval no longer applies");
});

test("provider adapters call fetch unbound, as the cron has no patched fetch to hide it", async () => {
  const native = globalThis.fetch;
  let unbound = false;
  globalThis.fetch = function (this: unknown) { unbound = this === undefined; return Promise.resolve(new Response("{}")); } as typeof fetch;
  try {
    await unboundFetch("https://example.com");
    assert.equal(unbound, true);
    unbound = false;
    const adapter = { fetcher: unboundFetch };
    await adapter.fetcher("https://example.com");
    assert.equal(unbound, true);
  } finally {
    globalThis.fetch = native;
  }
});

test("one failed adoption does not stop the scan", async () => {
  const db = { prepare: (sql: string) => ({ bind: () => ({ first: async () => sql.includes("FROM budgets") ? { amountMicros: 10_000_000 } : { micros: 0 } }) }) } as unknown as D1Database;
  const result = await refreshCompetitorSources({
    db, listCompetitorIds: async () => ["c"], loadRegister: async () => [row({ url: "https://acme.com/news" }), row({ url: "https://acme.com/blog", sourceClass: "blog" })],
    adoptSource: async (source) => { if (source.sourceClass === "blog") throw new Error("bad url"); },
    scanDueSources: async () => [{ status: "captured" }],
  }, now);
  assert.deepEqual(result, { status: "completed", adopted: 1, checked: 1, captured: 1 });
});
