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

test("repeated mentions of one occurrence become one change that keeps every source and wording", () => {
  const cite = (id: string) => ({ evidenceId: id, excerpt: `quote ${id}`, evidenceSpanId: null, evidenceTitle: `Page ${id}`, sourceUrl: `https://acme.example/${id}`, publishedAt: null, retrievedAt: "2026-11-21" }) as CiEvent["citations"][number];
  const result = summariseCompanyChanges({
    company, now, period: resolveChangePeriod({}, now), sources: [source()],
    events: [
      event("a", { description: "Northwind adds iXBRL tagging to Enterprise plans", eventDate: "2026-11-10", citations: [cite("e1")] }),
      event("b", { description: "Northwind adds iXBRL tagging for Enterprise plan customers", eventDate: "2026-11-11", citations: [cite("e2"), cite("e1")], reviewedAt: null }),
      event("c", { description: "Northwind adds iXBRL tagging to Enterprise plans", eventDate: "2026-09-20", citations: [cite("e3")] }),
      event("d", { description: "Northwind opens a Lisbon office", eventDate: "2026-11-10", citations: [cite("e4")] }),
      event("lis", { description: "Northwind opens a Lisbon office", eventDate: "2026-11-02", citations: [cite("e6")] }),
      event("ber", { description: "Northwind opens a Berlin office", eventDate: "2026-11-03", citations: [cite("e7")] }),
      event("mon1", { description: "Northwind opens a Paris office", eventDate: "2026-10-01", datePrecision: "month", citations: [cite("e8")] }),
      event("mon2", { description: "Northwind opens a Rome office", eventDate: "2026-10-01", datePrecision: "month", citations: [cite("e9")] }),
      event("e", { description: "Northwind adds iXBRL tagging to Enterprise plans", eventType: "pricing_change", eventDate: "2026-11-10", citations: [cite("e5")] }),
    ],
  });
  assert.equal(result.changes.length, 8, "a shared quote is one change; a month apart, another type, another subject, similar wording alone or month-only dates are not");
  const merged = result.changes.find((change) => change.mentions === 2)!;
  assert.deepEqual(merged.evidence.map((item) => item.evidenceId).sort(), ["e1", "e2"], "every source kept, none duplicated");
  assert.equal(merged.alsoDescribedAs.length, 1);
  assert.equal(merged.aiUnreviewed, false, "led by the reviewed member; not called unreviewed because one mention was");
  assert.equal(merged.status.label, "Accepted and reviewed");
  assert.equal(result.changes.filter((change) => change.mentions === 1).length, 7);
  const withWords = summariseCompanyChanges({
    company, now, period: resolveChangePeriod({}, now), sources: [source()],
    events: [event("x", { description: "Northwind adds SSO support", rationale: null }), event("y", { description: "Northwind adds SSO support for admins", rationale: "Answers our security objection.", confidence: 80, reviewedAt: null })],
  });
  assert.deepEqual(withWords.changes[0].implication, { text: "Answers our security objection.", confidence: "High" }, "a merge keeps an implication recorded on another mention");
});

test("an implication is the extraction's own words, labelled with a confidence word; none is invented", () => {
  const result = summariseCompanyChanges({
    company, now, period: resolveChangePeriod({}, now), sources: [source()],
    events: [event("with", { description: "Northwind ships SSO", rationale: "Competes with our enterprise security story.", confidence: 55 }), event("without", { description: "Northwind hires a CTO", eventDate: "2026-11-01" })],
  });
  const withText = result.changes.find((change) => change.description === "Northwind ships SSO")!;
  assert.deepEqual(withText.implication, { text: "Competes with our enterprise security story.", confidence: "Medium" });
  assert.equal(result.changes.find((change) => change.description === "Northwind hires a CTO")!.implication, null);
});

test("ranked insights in the period appear with their first implication and how many assumptions they rest on", () => {
  const insight = (id: string, generatedAt: string, finalScore: number, assumptions: string[] = []) => ({ id, title: `Insight ${id}`, generatedAt, implications: [`Implication ${id}`], assumptions, confidence: 72, finalScore });
  const result = summariseCompanyChanges({
    company, now, period: resolveChangePeriod({}, now), sources: [source()], events: [],
    insights: [insight("old", "2026-01-01T00:00:00.000Z", 99), insight("low", "2026-11-01T00:00:00.000Z", 10), insight("top", "2026-11-02T00:00:00.000Z", 80, ["a", "b"])],
  });
  assert.deepEqual(result.insights.map((item) => item.id), ["top", "low"], "in period only, best first");
  assert.deepEqual([result.insights[0].implication, result.insights[0].assumptions, result.insights[0].confidence], ["Implication top", 2, "High"]);
});

test("since last viewed: new means recorded after this person's marker; no marker means not tracking, and a late arrival is never hidden", () => {
  const period = resolveChangePeriod({ days: "90" }, now);
  const events = [
    event("seen", { description: "Northwind ships SSO", createdAt: "2026-11-20T08:00:00.000Z" }),
    event("fresh", { description: "Northwind opens a Lisbon office", eventDate: "2026-11-25", createdAt: "2026-12-02T08:00:00.000Z" }),
    event("late", { description: "Northwind cuts prices in the DACH region", eventDate: "2026-01-10", createdAt: "2026-12-03T08:00:00.000Z" }),
  ];
  const untracked = summariseCompanyChanges({ company, now, period, sources: [source()], events });
  assert.deepEqual([untracked.seenThrough, untracked.newCount, untracked.changes.map((change) => change.isNew)], [null, 0, [null, null]], "nothing is called new before tracking starts");
  assert.equal(untracked.newOutsidePeriod, 0);
  const tracked = summariseCompanyChanges({ company, now, period, sources: [source()], events, seenThrough: "2026-12-01T00:00:00.000Z" });
  assert.deepEqual(tracked.changes.map((change) => [change.id, change.isNew]), [["fresh", true], ["seen", false]]);
  assert.equal(tracked.newCount, 1);
  assert.equal(tracked.newOutsidePeriod, 1, "the late arrival dated outside the period is counted, not hidden");
  const merged = summariseCompanyChanges({
    company, now, period, sources: [source()], seenThrough: "2026-12-01T00:00:00.000Z",
    events: [event("a", { description: "Northwind adds iXBRL tagging to Enterprise plans", createdAt: "2026-11-15T00:00:00.000Z" }), event("b", { description: "Northwind adds iXBRL tagging for Enterprise plan customers", createdAt: "2026-12-02T00:00:00.000Z" })],
  });
  assert.equal(merged.changes[0].isNew, false, "a new mention of an already-seen change does not make it new");
});
