import assert from "node:assert/strict";
import test from "node:test";
import { percentChange, resolveCostPeriodSelection } from "../lib/cost-periods";

const now = new Date("2026-08-02T15:00:00.000Z");

test("resolves rolling 14 and 30 day ranges including today", () => {
  const fourteen = resolveCostPeriodSelection({ range: "14d" }, now);
  const thirty = resolveCostPeriodSelection({ range: "30d" }, now);
  assert.equal(fourteen.current.startInput, "2026-07-20");
  assert.equal(fourteen.current.endInput, "2026-08-02");
  assert.equal(thirty.current.startInput, "2026-07-04");
  assert.equal(thirty.current.endInput, "2026-08-02");
});

test("resolves week and month presets with an equally sized prior interval", () => {
  const week = resolveCostPeriodSelection({ range: "week", compare: "previous" }, now);
  assert.deepEqual(
    [week.current.startInput, week.current.endInput, week.comparison?.startInput, week.comparison?.endInput],
    ["2026-07-27", "2026-08-02", "2026-07-20", "2026-07-26"],
  );

  const month = resolveCostPeriodSelection({ range: "month", compare: "previous" }, now);
  assert.deepEqual(
    [month.current.startInput, month.current.endInput, month.comparison?.startInput, month.comparison?.endInput],
    ["2026-08-01", "2026-08-02", "2026-07-30", "2026-07-31"],
  );
});

test("accepts valid custom ranges and falls back safely for invalid dates", () => {
  const custom = resolveCostPeriodSelection({
    range: "custom",
    start: "2026-06-01",
    end: "2026-06-30",
    compare: "custom",
    compareStart: "2026-05-01",
    compareEnd: "2026-05-31",
  }, now);
  assert.equal(custom.current.label, "1 Jun – 30 Jun 2026");
  assert.equal(custom.comparison?.label, "1 May – 31 May 2026");

  const invalid = resolveCostPeriodSelection({ range: "custom", start: "bad", end: "2026-01-01" }, now);
  assert.equal(invalid.current.startInput, "2026-07-04");

  const oversized = resolveCostPeriodSelection({ range: "custom", start: "2024-01-01", end: "2026-01-01" }, now);
  assert.equal(oversized.current.startInput, "2026-07-04");
});

test("calculates comparison percentages including a zero baseline", () => {
  assert.equal(percentChange(75, 100), -25);
  assert.equal(percentChange(125, 100), 25);
  assert.equal(percentChange(0, 0), 0);
  assert.equal(percentChange(10, 0), null);
});
