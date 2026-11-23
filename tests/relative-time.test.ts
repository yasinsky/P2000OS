import assert from "node:assert/strict";
import test from "node:test";
import { resolveTimePhrase } from "../lib/competitive-intelligence/relative-time";

const AT = "2026-02-14";
const r = (phrase: string, anchor: string | null = AT) => resolveTimePhrase(phrase, anchor);

test("named periods resolve without an anchor", () => {
  assert.deepEqual(r("Q2 2026", null), { start: "2026-04-01", end: "2026-06-30", precision: "quarter", relative: false });
  assert.deepEqual(r("H1 2026", null), { start: "2026-01-01", end: "2026-06-30", precision: "half", relative: false });
  assert.deepEqual(r("in 2025", null), { start: "2025-01-01", end: "2025-12-31", precision: "year", relative: false });
  assert.deepEqual(r("February 2024", null), { start: "2024-02-01", end: "2024-02-29", precision: "month", relative: false });
  assert.deepEqual(r("since 2024", null), { start: "2024-01-01", end: null, precision: "year", relative: false });
  assert.deepEqual(r("by 2027", null), { start: null, end: "2027-12-31", precision: "year", relative: false });
});

test("relative phrases are anchored to the publication date, across year boundaries", () => {
  assert.deepEqual(r("last quarter"), { start: "2025-10-01", end: "2025-12-31", precision: "quarter", relative: true });
  assert.deepEqual(r("this quarter"), { start: "2026-01-01", end: "2026-03-31", precision: "quarter", relative: true });
  assert.deepEqual(r("next quarter"), { start: "2026-04-01", end: "2026-06-30", precision: "quarter", relative: true });
  assert.deepEqual(r("last month", "2026-01-20"), { start: "2025-12-01", end: "2025-12-31", precision: "month", relative: true });
  assert.deepEqual(r("last year"), { start: "2025-01-01", end: "2025-12-31", precision: "year", relative: true });
  assert.deepEqual(r("in the last 6 months"), { start: "2025-08-14", end: "2026-02-14", precision: "day", relative: true });
  assert.deepEqual(r("next quarter", "2026-11-02"), { start: "2027-01-01", end: "2027-03-31", precision: "quarter", relative: true });
});

test("no anchor or no understanding means no interval, never a guess", () => {
  assert.equal(r("last quarter", null), null);
  assert.equal(r("last quarter", "not a date"), null);
  assert.equal(r("soon"), null);
  assert.equal(r("sometime in the near future"), null);
});
