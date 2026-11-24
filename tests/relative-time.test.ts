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

test("exact dates in the formats statements use resolve to a single day", () => {
  const day = (date: string, relative = false) => ({ start: date, end: date, precision: "day", relative });
  for (const phrase of ["2026-10-15", "15 October 2026", "15 October, 2026", "October 15, 2026", "October 15 2026"]) assert.deepEqual(r(phrase, null), day("2026-10-15"), phrase);
  assert.deepEqual(r("3 November, 2026", null), day("2026-11-03"));
  assert.equal(r("31 February 2026", null), null);
  assert.deepEqual(r("October 14"), day("2026-10-14", true));
  assert.equal(r("October 14", null), null);
  assert.deepEqual(r("now"), day("2026-02-14", true));
  assert.equal(r("current", null), null);
});

test("open spans, financial years and seasons resolve to ranges", () => {
  assert.deepEqual(r("from 1 July 2027", null), { start: "2027-07-01", end: null, precision: "day", relative: false });
  assert.deepEqual(r("2027 onwards", null), { start: "2027-01-01", end: null, precision: "year", relative: false });
  for (const phrase of ["FY2023", "FY 2023", "financial year 2023", "fiscal year 2023", "founded 2023"]) assert.deepEqual(r(phrase, null), { start: "2023-01-01", end: "2023-12-31", precision: "year", relative: false }, phrase);
  assert.deepEqual(r("Spring 2025", null), { start: "2025-03-01", end: "2025-05-31", precision: "quarter", relative: false });
  assert.equal(r("Amplify 2026", null), null);
  assert.equal(r("almost a year"), null);
});
