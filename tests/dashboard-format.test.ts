import assert from "node:assert/strict";
import test from "node:test";
import { DASHBOARD_VIEWS, SETTINGS_TABS, barPercent, formatMicros, formatMs, formatPercent, formatUsd, resolveView } from "../lib/dashboard-format";

test("views and tabs fall back to the first option for unknown input", () => {
  assert.equal(resolveView(DASHBOARD_VIEWS, undefined), "spend");
  assert.equal(resolveView(DASHBOARD_VIEWS, "routing"), "routing");
  assert.equal(resolveView(DASHBOARD_VIEWS, ["operations", "spend"]), "operations");
  assert.equal(resolveView(SETTINGS_TABS, "nope"), "budgets");
});

test("money, latency and percentages format without inventing data", () => {
  assert.equal(formatUsd(null), "–");
  assert.equal(formatUsd(0), "$0.00");
  assert.equal(formatUsd(1.234), "$1.23");
  assert.equal(formatUsd(0.0042), "$0.0042");
  assert.equal(formatMicros(2_500_000), "$2.50");
  assert.equal(formatMicros(undefined), "–");
  assert.equal(formatMs(null), "–");
  assert.equal(formatMs(850), "850 ms");
  assert.equal(formatMs(2400), "2.4 s");
  assert.equal(formatPercent(1, 4), "25%");
  assert.equal(formatPercent(0, 0), "–");
});

test("bar widths scale to the largest value and keep tiny values visible", () => {
  assert.equal(barPercent(0, 10), 0);
  assert.equal(barPercent(10, 10), 100);
  assert.equal(barPercent(5, 10), 50);
  assert.equal(barPercent(0.01, 10), 2);
  assert.equal(barPercent(5, 0), 0);
});
