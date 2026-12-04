import assert from "node:assert/strict";
import test from "node:test";
import { resolveChangePeriod, summariseCompanyChanges, summariseCoverage, type CoverageSource } from "../lib/competitive-intelligence/changes";
import type { CiEvent } from "../lib/competitive-intelligence/events";

const now = new Date("2026-12-04T10:00:00.000Z");

function event(id: string, overrides: Partial<CiEvent> = {}): CiEvent {
  return {
    id, companyId: "c1", companyName: "Northwind", companyCategory: "competitor", companyIsSelf: false, companyArchived: false,
    eventDate: "2026-11-20", datePrecision: "day", eventType: "release", appearanceRole: null, description: `Event ${id}`, context: null,
    state: "accepted", origin: "extracted", manualNote: null, sourceUrl: null, confidence: 80, rationale: null,
    supersedesId: null, supersededById: null, relation: null, relatedEventId: null, operationId: null, taskId: null, schemaVersion: null,
    rejectionReason: null, createdAt: "2026-11-21T08:00:00.000Z", reviewedAt: "2026-11-22T08:00:00.000Z",
    citations: [{ evidenceId: "ev1", excerpt: "quote", evidenceSpanId: null, evidenceTitle: "Release notes", sourceUrl: null, publishedAt: null, retrievedAt: "2026-11-21" }],
    dates: [], ...overrides,
  } as CiEvent;
}
const source = (overrides: Partial<CoverageSource> = {}): CoverageSource => ({ enabled: true, monitoringState: "monitor", latestStatus: "captured", lastCheckedAt: "2026-12-03T10:00:00.000Z", cadenceHours: 24, ...overrides });
const company = { id: "c1", name: "Northwind", isSelf: false };

test("the period is explicit: a valid range wins, presets are limited, bad input falls back to the default", () => {
  assert.deepEqual(resolveChangePeriod({}, now), { from: "2026-09-05", to: "2026-12-04", days: 90, label: "Last 90 days (5 Sept 2026 to 4 Dec 2026)" });
  assert.equal(resolveChangePeriod({ days: "30" }, now).from, "2026-11-04");
  assert.equal(resolveChangePeriod({ days: "45" }, now).days, 90, "only the offered presets");
  assert.equal(resolveChangePeriod({ days: "abc" }, now).days, 90);
  const custom = resolveChangePeriod({ from: "2026-01-01", to: "2026-03-31", days: "30" }, now);
  assert.deepEqual([custom.from, custom.to, custom.days], ["2026-01-01", "2026-03-31", null]);
  assert.equal(resolveChangePeriod({ from: "2026-03-31", to: "2026-01-01" }, now).days, 90, "a reversed range is ignored");
  assert.equal(resolveChangePeriod({ from: "2026-02-30", to: "2026-03-01" }, now).days, 90, "an impossible date is ignored");
});

test("coverage separates no sources, never captured, failing, stale and current", () => {
  assert.equal(summariseCoverage([], now).state, "no_sources");
  assert.equal(summariseCoverage([source({ enabled: false })], now).state, "no_sources");
  assert.match(summariseCoverage([source({ monitoringState: "blocked" })], now).explanation, /1 is held until you confirm/);
  assert.equal(summariseCoverage([source({ monitoringState: "ignore" })], now).state, "no_sources");
  assert.equal(summariseCoverage([source({ lastCheckedAt: null, latestStatus: "not_checked" })], now).state, "never_captured");
  assert.equal(summariseCoverage([source({ latestStatus: "failed" })], now).state, "failing");
  assert.equal(summariseCoverage([source({ lastCheckedAt: "2026-10-01T00:00:00.000Z" })], now).state, "stale");
  const mixed = summariseCoverage([source(), source({ latestStatus: "blocked" })], now);
  assert.deepEqual([mixed.state, mixed.failing], ["ok", 1]);
  assert.match(mixed.explanation, /1 of 2 monitored sources failed/);
  const current = summariseCoverage([source({ lastCheckedAt: "2026-11-25T00:00:00.000Z", cadenceHours: 24 * 14 })], now);
  assert.equal(current.state, "ok", "a slow cadence is not stale until three cadences pass");
});

test("changes in the period are accepted events, newest first, with event date and discovery time kept apart", () => {
  const result = summariseCompanyChanges({
    company, now, period: resolveChangePeriod({ days: "90" }, now), sources: [source()],
    events: [
      event("old-in", { eventDate: "2026-10-01", createdAt: "2026-12-01T00:00:00.000Z" }),
      event("new", { eventDate: "2026-11-20" }),
      event("proposed", { state: "proposed", reviewedAt: null }),
      event("rejected", { state: "rejected" }),
      event("superseded", { supersededById: "new" }),
      event("before", { eventDate: "2026-05-01" }),
    ],
  });
  assert.equal(result.state, "changes");
  assert.deepEqual(result.changes.map((change) => change.id), ["new", "old-in"]);
  assert.equal(result.changes[1].eventDate, "2026-10-01");
  assert.equal(result.changes[1].discoveredAt, "2026-12-01T00:00:00.000Z", "a late discovery is not the event date");
  assert.equal(result.proposedInPeriod, 1);
  assert.equal(result.olderAccepted, 1);
});

test("an accepted event with no stored evidence is flagged as outside the dossier; AI-filed is named once", () => {
  const result = summariseCompanyChanges({
    company, now, period: resolveChangePeriod({}, now), sources: [source()],
    events: [event("manual", { origin: "manual", manualNote: "from release notes", citations: [] }), event("ai", { reviewedAt: null })],
  });
  const manual = result.changes.find((change) => change.id === "manual")!;
  const ai = result.changes.find((change) => change.id === "ai")!;
  assert.equal(manual.inDossier, false);
  assert.equal(ai.inDossier, true);
  assert.equal(ai.status.label, "AI, unreviewed");
  assert.match(ai.status.hint ?? "", /On the Timeline now/);
});

test("an empty period says which kind of empty: quiet with good coverage, or a coverage gap", () => {
  const period = resolveChangePeriod({}, now);
  const quiet = summariseCompanyChanges({ company, now, period, sources: [source()], events: [event("before", { eventDate: "2026-05-01" })] });
  assert.equal(quiet.state, "none_in_period");
  assert.equal(quiet.olderAccepted, 1);
  const gap = summariseCompanyChanges({ company, now, period, sources: [source({ latestStatus: "failed" })], events: [] });
  assert.equal(gap.state, "coverage_gap");
  assert.equal(summariseCompanyChanges({ company, now, period, sources: [], events: [] }).coverage.state, "no_sources");
  const future = summariseCompanyChanges({ company, now, period: resolveChangePeriod({ from: "2026-12-01", to: "2027-01-31" }, now), sources: [source()], events: [event("soon", { eventDate: "2026-12-20" })] });
  assert.equal(future.changes[0].futureDated, true, "a scheduled event is not described as past");
});
