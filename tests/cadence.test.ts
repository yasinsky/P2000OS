import assert from "node:assert/strict";
import test from "node:test";
import { measureCadence } from "../lib/competitive-intelligence/cadence";

const NOW = new Date("2026-11-23T12:00:00Z");
const every = (days: number, count: number, endDaysAgo = 1) =>
  Array.from({ length: count }, (_, index) => new Date(NOW.getTime() - (endDaysAgo + (count - 1 - index) * days) * 86_400_000).toISOString().slice(0, 10));

test("too few dated items claim no rhythm", () => {
  assert.equal(measureCadence([], NOW).status, "insufficient");
  const three = measureCadence(every(7, 3), NOW);
  assert.equal(three.status, "insufficient");
  assert.equal(three.medianGapDays, null);
  assert.match(three.summary, /Too few/);
});

test("a steady weekly publisher is regular and described in weeks", () => {
  const cadence = measureCadence(every(7, 10), NOW);
  assert.equal(cadence.status, "regular");
  assert.equal(cadence.medianGapDays, 7);
  assert.equal(cadence.daysSinceLast, 1);
  assert.match(cadence.summary, /about every 7 days; last item 1 day ago/);
});

test("silence: far beyond the usual and the longest ordinary gap", () => {
  const cadence = measureCadence(every(7, 10, 60), NOW);
  assert.equal(cadence.status, "silent");
  assert.match(cadence.summary, /nothing new for 60 days/);
  assert.equal(measureCadence(every(7, 10, 12), NOW).status, "regular", "a late item is not silence");
});

test("burst: several items in the recent window where the rhythm predicts about one", () => {
  const usual = every(30, 8, 40);
  const burst = [...usual, "2026-11-12", "2026-11-17", "2026-11-20", "2026-11-22"];
  const cadence = measureCadence(burst, NOW);
  assert.equal(cadence.status, "burst");
  assert.equal(cadence.recentItems, 4);
  assert.ok((cadence.expectedRecent ?? 99) < 2);
});

test("items dated after today are announcements, not publications; same-day items count once for the rhythm", () => {
  const withFuture = measureCadence([...every(7, 10), "2026-12-15"], NOW);
  assert.equal(withFuture.lastAt, every(7, 10)[9]);
  const sameDay = measureCadence(["2026-11-01", "2026-11-01", "2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22"], NOW);
  assert.equal(sameDay.days, 4);
  assert.equal(sameDay.medianGapDays, 7);
});

test("silence is measured to the last check: a place nobody has fetched lately cannot be called quiet", () => {
  const dates = every(7, 10, 60);
  assert.equal(measureCadence(dates, NOW, { checkedAt: "2026-11-22T05:00:00Z" }).status, "silent");
  assert.equal(measureCadence(dates, NOW, { checkedAt: "2026-09-30T05:00:00Z" }).status, "regular", "last looked at long ago, so the quiet is not established");
});
