import assert from "node:assert/strict";
import test from "node:test";
import { MonthlyCapReachedError, assertWithinMonthlyCap, monthStart, readMonthlyCap, withMonthlyCap } from "../lib/monthly-cap";

const now = new Date("2026-11-15T10:00:00Z");

// Answers the two reads the cap makes: active budget, then month-to-date usage.
function fakeDb(capMicros: number | null, spentMicros: number) {
  return {
    prepare: (sql: string) => ({
      bind: (..._args: unknown[]) => ({
        first: async () => sql.includes("FROM budgets")
          ? (capMicros == null ? null : { amountMicros: capMicros })
          : { micros: spentMicros },
      }),
    }),
  } as unknown as D1Database;
}

test("month starts on the first in UTC", () => {
  assert.equal(monthStart(now), "2026-11-01T00:00:00.000Z");
});

test("no cap never counts as exceeded", async () => {
  const state = await readMonthlyCap(fakeDb(null, 5_000_000), now);
  assert.deepEqual(state, { capUsd: null, spentUsd: 5, exceeded: false });
  await assertWithinMonthlyCap(fakeDb(null, 5_000_000), now);
});

test("search stops at the cap", async () => {
  await assertWithinMonthlyCap(fakeDb(10_000_000, 9_990_000), now);
  await assert.rejects(assertWithinMonthlyCap(fakeDb(10_000_000, 10_000_000), now), MonthlyCapReachedError);
});

test("routed tasks are refused when the estimate would pass the cap, otherwise quotas decide", async () => {
  let quotaCalls = 0;
  const quotas = { checkQuota: async () => { quotaCalls += 1; return { allowed: true }; } };
  const refused = await withMonthlyCap(fakeDb(10_000_000, 9_990_000), quotas).checkQuota("task_kind", "x", 0.02);
  assert.equal(refused.allowed, false);
  assert.equal(refused.failureCategory, "WORKFLOW_BUDGET_EXCEEDED");
  assert.equal(quotaCalls, 0);
  const allowed = await withMonthlyCap(fakeDb(10_000_000, 9_000_000), quotas).checkQuota("task_kind", "x", 0.02);
  assert.equal(allowed.allowed, true);
  assert.equal(quotaCalls, 1);
});
