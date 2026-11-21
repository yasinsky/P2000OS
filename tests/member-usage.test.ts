import assert from "node:assert/strict";
import test from "node:test";
import { describeRunOutcome, getMemberUsage } from "../lib/member-usage";

test("run outcomes are plain language and never echo raw error text", () => {
  assert.deepEqual(describeRunOutcome("completed", 1, null), { text: "Done", tone: "success" });
  const retried = describeRunOutcome("completed", 2, "PROVIDER_RATE_LIMIT");
  assert.equal(retried.tone, "warning");
  assert.match(retried.text, /rate limiting/);
  const failed = describeRunOutcome("failed", 3, "OUTPUT_SCHEMA_FAILED");
  assert.equal(failed.tone, "danger");
  assert.match(failed.text, /3 tries/);
  assert.match(describeRunOutcome("failed", 1, "SOMETHING_NEW").text, /unexpected problem/);
  assert.equal(describeRunOutcome(null, 0, null).tone, "neutral");
});

test("member usage reads only the given workspace database and maps the rows", async () => {
  const sqls: string[] = [];
  const db = {
    prepare(sql: string) {
      sqls.push(sql);
      const rows = sql.includes("FROM usage_events") && sql.includes("GROUP BY module")
        ? [{ module: "competitor-intelligence", task: "extract", calls: 3, failed: 1, micros: 1_500_000 }]
        : sql.includes("FROM ai_task_runs")
          ? [{ taskId: "t1", at: "2026-11-20T10:00:00Z", module: "competitor-intelligence", taskKind: "extraction", finalStatus: "completed", attempts: 2, micros: 20_000, model: "gpt-5-mini", failure: "PROVIDER_TIMEOUT" }]
          : [];
      return {
        bind() { return this; },
        async all() { return { results: rows }; },
        async first() { return sql.includes("key_source <>") ? { micros: 250_000 } : sql.includes("amount_micros") ? null : { micros: 2_000_000 }; },
      };
    },
  } as unknown as D1Database;
  const usage = await getMemberUsage(db, new Date("2026-11-21T12:00:00Z"));
  assert.equal(usage.month, "2026-11");
  assert.equal(usage.ownKeySpendUsd, 0.25);
  assert.equal(usage.byTask[0].costUsd, 1.5);
  assert.equal(usage.recent[0].model, "gpt-5-mini");
  assert.equal(usage.recent[0].tone, "warning");
  assert.match(usage.recent[0].outcome, /too long/);
  assert.ok(sqls.every((sql) => !sql.includes("app_users")), "no other people's data");
});

test("members get My usage first and never the routing or per-user tabs", async () => {
  const { availableDashboardViews } = await import("../lib/dashboard-format");
  assert.deepEqual(availableDashboardViews(false), ["mine", "spend", "operations", "policy"]);
  assert.deepEqual(availableDashboardViews(true), ["spend", "routing", "operations", "policy", "users", "mine"]);
});
