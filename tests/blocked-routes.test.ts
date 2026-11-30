import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  BLOCKED_RETRY_MS, describeBlockedAttempts, isBlockedFailure, nextDirectRetryAt, orderedRoutes,
  runFallbackLadder, shouldTryDirect, type HostRouteEntry, type RouteRunners,
} from "../lib/competitive-intelligence/blocked-routes";
import { SourceAcquisitionError, type AcquiredDocument } from "../lib/competitive-intelligence/collection";
import { D1CompetitiveIntelligenceRepository } from "../lib/competitive-intelligence/repository";

const doc = (route: "feed" | "search_snippets") => ({ captureRoute: route, normalizedContent: "x" }) as unknown as AcquiredDocument;
const fail = (code: string) => async () => { throw new SourceAcquisitionError("no", code); };

test("block classes: robots, login/bot wall, 429 and 403; ordinary errors are not blocks", () => {
  assert.equal(isBlockedFailure("ROBOTS_BLOCKED"), true);
  assert.equal(isBlockedFailure("AUTHENTICATION_REQUIRED", 403), true);
  assert.equal(isBlockedFailure("SOURCE_HTTP_ERROR", 429), true);
  assert.equal(isBlockedFailure("SOURCE_HTTP_ERROR", 403), true);
  assert.equal(isBlockedFailure("SOURCE_HTTP_ERROR", 500), false);
  assert.equal(isBlockedFailure("SOURCE_TIMEOUT"), false);
});

test("ladder stops at the first route that works and labels it", async () => {
  const calls: string[] = [];
  const runners: RouteRunners = {
    feed: async () => { calls.push("feed"); return doc("feed"); },
    search_snippets: async () => { calls.push("search_snippets"); return doc("search_snippets"); },
  };
  const result = await runFallbackLadder(["feed", "search_snippets"], runners);
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["feed"]);
  assert.equal(result.ok && result.route, "feed");
});

test("ladder falls through to snippets when the feed route fails", async () => {
  const result = await runFallbackLadder(["feed", "search_snippets"], {
    feed: fail("EMPTY_EXTRACTED_CONTENT"),
    search_snippets: async () => doc("search_snippets"),
  });
  assert.ok(result.ok);
  assert.equal(result.route, "search_snippets");
  assert.deepEqual(result.tried.map((t) => [t.route, t.outcome]), [["feed", "nothing_found"], ["search_snippets", "worked"]]);
  assert.equal(result.document.captureRoute, "search_snippets");
});

test("ladder reports every attempt when all routes fail, and the plain-language summary", async () => {
  const result = await runFallbackLadder(["feed", "search_snippets"], {
    feed: fail("ROBOTS_BLOCKED"),
    search_snippets: fail("SEARCH_NOT_CONFIGURED"),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.tried.map((t) => t.outcome), ["not_available", "not_available"]);
  const text = describeBlockedAttempts(result.tried);
  assert.match(text, /page itself/);
  assert.match(text, /news feed/);
  assert.match(text, /public search results/);
  assert.match(text, /None gave us readable content/);
});

test("the remembered route is tried first, the rest keep ladder order", () => {
  const entry = (lastRoute: HostRouteEntry["lastRoute"]): HostRouteEntry => ({ host: "h", state: "blocked", lastRoute, blockedCode: "ROBOTS_BLOCKED", blockedSince: null, nextDirectRetryAt: null });
  assert.deepEqual(orderedRoutes(null), ["feed", "search_snippets"]);
  assert.deepEqual(orderedRoutes(entry("search_snippets")), ["search_snippets", "feed"]);
  assert.deepEqual(orderedRoutes(entry("direct")), ["feed", "search_snippets"]);
});

test("a blocked host is re-probed directly only once a week", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const blocked = (next: string | null): HostRouteEntry => ({ host: "h", state: "blocked", lastRoute: "search_snippets", blockedCode: "ROBOTS_BLOCKED", blockedSince: "2026-11-24T00:00:00Z", nextDirectRetryAt: next });
  assert.equal(shouldTryDirect(null, now), true);
  assert.equal(shouldTryDirect({ ...blocked(null), state: "ok" }, now), true);
  assert.equal(shouldTryDirect(blocked(nextDirectRetryAt(now)), now), false);
  // A person pressing Capture now is waiting for the real page: re-probe even before the weekly date.
  assert.equal(shouldTryDirect(blocked(nextDirectRetryAt(now)), now, { userInitiated: true }), true);
  assert.equal(shouldTryDirect(blocked(nextDirectRetryAt(new Date(now.getTime() - BLOCKED_RETRY_MS))), now), true);
  assert.equal(BLOCKED_RETRY_MS, 7 * 24 * 3_600_000);
});

function shim(sqlite: DatabaseSync): D1Database {
  return {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) { values = args; return statement; },
        async first() { return (sqlite.prepare(sql).get(...(values as never[])) as unknown) ?? null; },
        async run() { sqlite.prepare(sql).run(...(values as never[])); return { meta: { changes: 1 } }; },
        async all() { return { results: sqlite.prepare(sql).all(...(values as never[])) }; },
      };
      return statement;
    },
  } as unknown as D1Database;
}

test("host ledger remembers the working route, keeps blocked_since, and clears on recovery", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("drizzle/0063_host_route_ledger.sql", "utf8"));
  const repo = new D1CompetitiveIntelligenceRepository(shim(sqlite));
  assert.equal(await repo.getHostRoute("workiva.com"), null);
  const base = { host: "workiva.com", blockedCode: "ROBOTS_BLOCKED", directAttempted: true, tried: [], nextDirectRetryAt: "2026-12-08T00:00:00.000Z" };
  await repo.recordHostRoute({ ...base, state: "blocked", lastRoute: "search_snippets", now: "2026-12-01T00:00:00.000Z" });
  await repo.recordHostRoute({ ...base, state: "blocked", lastRoute: "search_snippets", directAttempted: false, now: "2026-12-02T00:00:00.000Z" });
  const blocked = await repo.getHostRoute("workiva.com");
  assert.equal(blocked?.state, "blocked");
  assert.equal(blocked?.lastRoute, "search_snippets");
  assert.equal(blocked?.blockedSince, "2026-12-01T00:00:00.000Z");
  assert.equal(blocked?.nextDirectRetryAt, "2026-12-08T00:00:00.000Z");
  await repo.recordHostRoute({ ...base, state: "ok", lastRoute: "direct", blockedCode: null, nextDirectRetryAt: null, now: "2026-12-09T00:00:00.000Z" });
  const ok = await repo.getHostRoute("workiva.com");
  assert.equal(ok?.state, "ok");
  assert.equal(ok?.blockedSince, null);
  assert.equal(shouldTryDirect(ok, new Date("2026-12-10T00:00:00Z")), true);
});

test("a missing ledger table (migration not yet applied) reads as no memory", async () => {
  const repo = new D1CompetitiveIntelligenceRepository(shim(new DatabaseSync(":memory:")));
  assert.equal(await repo.getHostRoute("x.com"), null);
  await repo.recordHostRoute({ host: "x.com", state: "blocked", lastRoute: null, blockedCode: "ROBOTS_BLOCKED", directAttempted: true, nextDirectRetryAt: null, tried: [], now: "2026-12-01T00:00:00.000Z" });
});
