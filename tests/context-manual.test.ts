import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  AXES_UPSERT_SQL, DEFAULT_AXES, PLACEMENT_UPSERT_SQL, THINKING_POINT_UPSERT_SQL,
  claimStrength, confidenceWord, deriveCampaignHooks, normaliseAxes, normalisePercent, normalisePoint,
} from "../lib/context-manual";

test("claim strength is a deterministic count bucket", () => {
  assert.deepEqual([-1, 0, 1, 2, 3, 5, 6, 40].map(claimStrength), [0, 0, 1, 1, 2, 2, 3, 3]);
});

test("placements are clamped, rounded and must be numbers", () => {
  assert.equal(normalisePercent(42.6), 43);
  assert.equal(normalisePercent(-5), 0);
  assert.equal(normalisePercent("250"), 100);
  assert.equal(normalisePercent("abc"), null);
  assert.equal(normalisePercent(null), null);
  assert.equal(normalisePercent(Number.NaN), null);
});

test("axis labels are trimmed, bounded and fall back to the defaults when empty", () => {
  assert.deepEqual(normaliseAxes({ xLabel: "  Reach  ", yLabel: "" }), { xLabel: "Reach", yLabel: DEFAULT_AXES.yLabel });
  assert.equal(normaliseAxes({ xLabel: "x".repeat(200) }).xLabel.length, 40);
  assert.deepEqual(normaliseAxes({}), { ...DEFAULT_AXES });
});

test("a thinking point needs a title", () => {
  assert.equal(normalisePoint({ title: "   ", body: "x" }), null);
  assert.deepEqual(normalisePoint({ title: " Price war ", body: " soon " }), { title: "Price war", body: "soon" });
});

test("campaign hooks reuse recommended actions with the insight's confidence, best first, without repeats", () => {
  const insight = (id: string, companyId: string, confidence: number, recommendedActions: string[]) =>
    ({ id, companyId, companyName: companyId.toUpperCase(), title: `Insight ${id}`, confidence, recommendedActions });
  const hooks = deriveCampaignHooks([
    insight("i1", "a", 55, ["Lead with uptime", "Lead with uptime", "  "]),
    insight("i2", "b", 90, ["Undercut on onboarding"]),
    insight("i3", "a", 30, ["lead with uptime"]),
  ]);
  assert.deepEqual(hooks.map((hook) => [hook.companyId, hook.title, hook.confidence]), [["b", "Undercut on onboarding", 90], ["a", "Lead with uptime", 55]]);
  assert.deepEqual(deriveCampaignHooks([]), []);
  assert.deepEqual([80, 50, 10].map(confidenceWord), ["High", "Medium", "Low"]);
});

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON; CREATE TABLE ci_companies (id TEXT PRIMARY KEY); INSERT INTO ci_companies VALUES ('a'), ('b');");
  sqlite.exec(readFileSync("drizzle/0026_context_manual.sql", "utf8").replaceAll("--> statement-breakpoint", ""));
  // The axes row also carries the chosen axis slugs from migration 0034.
  sqlite.exec(readFileSync("drizzle/0034_positioning.sql", "utf8").replaceAll("--> statement-breakpoint", ""));
  return sqlite;
}

test("placing a company again moves it; out-of-range or unknown companies are refused", () => {
  const sqlite = database();
  const read = () => sqlite.prepare("SELECT x, y FROM ci_positioning_placements WHERE company_id = 'a'").all().map((row) => ({ ...row }));
  sqlite.prepare(PLACEMENT_UPSERT_SQL).run("a", 10, 20, "t1");
  sqlite.prepare(PLACEMENT_UPSERT_SQL).run("a", 70, 80, "t2");
  assert.deepEqual(read(), [{ x: 70, y: 80 }]);
  assert.throws(() => sqlite.prepare(PLACEMENT_UPSERT_SQL).run("a", 101, 0, "t3"));
  assert.throws(() => sqlite.prepare(PLACEMENT_UPSERT_SQL).run("ghost", 1, 1, "t3"));
  sqlite.exec("DELETE FROM ci_companies WHERE id = 'a'");
  assert.deepEqual(read(), [], "placements go away with their company");
});

test("axis labels keep a single row; thinking points upsert by id", () => {
  const sqlite = database();
  sqlite.prepare(AXES_UPSERT_SQL).run("Reach", "Depth", "t1");
  sqlite.prepare(AXES_UPSERT_SQL).run("Cost", "Speed", "t2");
  assert.deepEqual(sqlite.prepare("SELECT id, x_label, y_label FROM ci_positioning_axes").all().map((row) => ({ ...row })), [{ id: 1, x_label: "Cost", y_label: "Speed" }]);
  sqlite.prepare(THINKING_POINT_UPSERT_SQL).run("p1", "First", "", "t1", "t1");
  sqlite.prepare(THINKING_POINT_UPSERT_SQL).run("p1", "Renamed", "why", "t2", "t2");
  assert.deepEqual(sqlite.prepare("SELECT title, body, created_at, updated_at FROM ci_thinking_points").all().map((row) => ({ ...row })), [{ title: "Renamed", body: "why", created_at: "t1", updated_at: "t2" }]);
});
