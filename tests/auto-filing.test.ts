import assert from "node:assert/strict";
import test from "node:test";
import { fileNewEvidence, isAutoFiled, shouldFileEvent, shouldFileSignal, type AutoFilingDependencies } from "../lib/competitive-intelligence/auto-filing";

const now = new Date("2026-11-15T10:00:00Z");

function db(capMicros: number | null, spentMicros = 0) {
  return {
    prepare: (sql: string) => ({ bind: () => ({
      first: async () => sql.includes("FROM budgets") ? (capMicros == null ? null : { amountMicros: capMicros }) : { micros: spentMicros },
    }) }),
  } as unknown as D1Database;
}

function deps(database: D1Database) {
  const filed: string[] = [];
  const completed: string[] = [];
  let extractions = 0;
  const value = {
    db: database,
    listCompaniesWithNewEvidence: async () => ["c1"],
    extractSignals: async () => { extractions += 1; return { operationId: "op", status: "proposed" }; },
    listProposedSignals: async () => [
      { id: "strong", confidence: 90, matchesSignalId: null, evidence: [{ evidenceId: "e1" }] },
      { id: "weak", confidence: 50, matchesSignalId: null, evidence: [] },
      { id: "duplicate", confidence: 90, matchesSignalId: "s0", evidence: [] },
    ],
    fileSignal: async (id: string) => { filed.push(id); return true; },
    markSignalProcessed: async () => null,
    countProposedSignals: async () => 2,
    completeOperation: async (id: string) => { completed.push(id); },
    extractEvents: async () => ({ operationId: "ev", status: "proposed" }),
    listProposedEvents: async () => [{ id: "event", confidence: 80 }, { id: "unsure", confidence: 40 }],
    fileEvent: async (id: string) => { filed.push(id); return true; },
  } as unknown as AutoFilingDependencies;
  return { value, filed, completed, extractions: () => extractions };
}

test("nothing runs without a cap or past it", async () => {
  const none = deps(db(null));
  assert.deepEqual(await fileNewEvidence(none.value, now), { status: "skipped", reason: "no_cap" });
  const spent = deps(db(10_000_000, 10_000_000));
  assert.deepEqual(await fileNewEvidence(spent.value, now), { status: "skipped", reason: "cap_reached" });
  assert.equal(none.extractions() + spent.extractions(), 0);
});

test("confident results are filed; the rest stay flagged for review", async () => {
  const run = deps(db(10_000_000));
  assert.deepEqual(await fileNewEvidence(run.value, now), { status: "completed", companies: 1, signalsFiled: 1, eventsFiled: 1, flagged: 3, failed: 0 });
  assert.deepEqual(run.filed, ["strong", "event"]);
  assert.deepEqual(run.completed, [], "the set stays awaiting review while items remain");
});

test("a failed Signal step still runs events, and the next company", async () => {
  const run = deps(db(10_000_000));
  const companies = ["c1", "c2"];
  const result = await fileNewEvidence({ ...run.value, listCompaniesWithNewEvidence: async () => companies, extractSignals: async (id) => { if (id === "c1") throw new Error("boom"); return { operationId: "op", status: "proposed" }; } }, now);
  assert.equal(result.status === "completed" && result.failed, 1);
  assert.equal(result.status === "completed" && result.eventsFiled, 2);
});

test("filing rules and the unreviewed label", () => {
  assert.equal(shouldFileSignal({ confidence: 70, matchesSignalId: null }), true);
  assert.equal(shouldFileSignal({ confidence: 69, matchesSignalId: null }), false);
  assert.equal(shouldFileEvent({ confidence: null }), false);
  assert.equal(isAutoFiled({ state: "accepted", reviewedAt: null }), true);
  assert.equal(isAutoFiled({ state: "accepted", reviewedAt: "2026-11-01" }), false);
  assert.equal(isAutoFiled({ state: "edited", reviewedAt: null }), false);
  assert.equal(isAutoFiled({ state: "accepted", reviewedAt: null, origin: "manual" }), false);
});

test("an event set with nothing left to review is completed, not left awaiting review", async () => {
  const run = deps(db(10_000_000));
  let calls = 0;
  await fileNewEvidence({ ...run.value, listProposedEvents: async () => (calls++ === 0 ? [{ id: "event", confidence: 80 }] : []) } as unknown as AutoFilingDependencies, now);
  assert.deepEqual(run.completed, ["ev"]);
});

import { reviewStatus } from "../lib/competitive-intelligence/auto-filing";

test("review status is one coherent label, never accepted plus unreviewed", () => {
  assert.equal(reviewStatus({ state: "accepted", reviewedAt: null }).label, "AI, unreviewed");
  // Every state says whether the item is on the Timeline now.
  assert.match(reviewStatus({ state: "accepted", reviewedAt: null }).hint ?? "", /^On the Timeline now/);
  assert.match(reviewStatus({ state: "accepted", reviewedAt: "2026-11-01" }).hint ?? "", /^On the Timeline\./);
  assert.match(reviewStatus({ state: "proposed", reviewedAt: null }).hint ?? "", /^Not on the Timeline until/);
  assert.match(reviewStatus({ state: "rejected", reviewedAt: "2026-11-01" }).hint ?? "", /^Not on the Timeline\./);
  assert.equal(reviewStatus({ state: "accepted", reviewedAt: "2026-11-01" }).label, "Accepted and reviewed");
  assert.equal(reviewStatus({ state: "accepted", reviewedAt: null, origin: "manual" }).label, "Accepted (entered by hand)");
  assert.equal(reviewStatus({ state: "proposed", reviewedAt: null }).tone, "warning");
  assert.equal(reviewStatus({ state: "rejected", reviewedAt: null }).label, "Rejected");
});
