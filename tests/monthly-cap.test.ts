import assert from "node:assert/strict";
import test from "node:test";
import { MonthlyCapReachedError, assertWithinMonthlyCap, monthStart, readMonthlyCap, saveMonthlyCap, withMonthlyCap } from "../lib/monthly-cap";

const now = new Date("2026-11-15T10:00:00Z");

// Answers the two reads the cap makes: active budget, then month-to-date usage.
function fakeDb(capMicros: number | null, spentMicros: number) {
  return {
    prepare: (sql: string) => ({
      bind: () => ({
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

function countingDb(capMicros: number, spentMicros: number) {
  const counter = { reads: 0 };
  const db = {
    prepare: (sql: string) => ({
      bind: () => ({
        first: async () => {
          counter.reads += 1;
          return sql.includes("FROM budgets") ? { amountMicros: capMicros } : { micros: spentMicros };
        },
      }),
      run: async () => ({}),
    }),
    batch: async () => [],
  } as unknown as D1Database;
  return { db, counter };
}

test("a burst of routed tasks reads the cap once, and again after the reuse window", async () => {
  const { db, counter } = countingDb(10_000_000, 1_000_000);
  const quotas = { checkQuota: async () => ({ allowed: true }) };
  const checker = withMonthlyCap(db, quotas);
  await Promise.all([1, 2, 3, 4].map(() => checker.checkQuota("task_kind", "x", 0.01)));
  assert.equal(counter.reads, 2, "one budget read and one usage read for the whole burst");
  await checker.checkQuota("task_kind", "x", 0.01);
  assert.equal(counter.reads, 2);
  await assertWithinMonthlyCap(db);
  assert.equal(counter.reads, 2);
});

test("saving a cap clears the reuse so the next check sees it", async () => {
  const { db, counter } = countingDb(10_000_000, 1_000_000);
  await assertWithinMonthlyCap(db);
  const before = counter.reads;
  await saveMonthlyCap(db, 5);
  assert.ok(counter.reads > before, "saving re-reads the state");
  const afterSave = counter.reads;
  await assertWithinMonthlyCap(db);
  assert.ok(counter.reads > afterSave, "the next check reads fresh state instead of the old reuse");
});
