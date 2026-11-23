import assert from "node:assert/strict";
import test from "node:test";
import { buildScanRecommendations, recommendScanInterval, scansPerMonthChange, type ScanSource } from "../lib/competitive-intelligence/adaptive-cadence";
import type { PublishingRow } from "../lib/competitive-intelligence/company-cadence";

const NOW = new Date("2026-11-23T12:00:00Z");
const c = (status: "regular" | "burst" | "silent" | "insufficient", medianGapDays: number | null) => ({ status, medianGapDays });

test("about two looks per publishing gap, sooner after a burst, later after a quiet, within one and thirty days", () => {
  assert.deepEqual(recommendScanInterval(c("regular", 14)), { hours: 168, reason: "usually publishes about every 14 days" });
  assert.equal(recommendScanInterval(c("regular", 1))?.hours, 24, "never below the daily cron");
  assert.equal(recommendScanInterval(c("regular", 200))?.hours, 720, "never above thirty days");
  assert.equal(recommendScanInterval(c("burst", 14))?.hours, 96);
  assert.equal(recommendScanInterval(c("silent", 14))?.hours, 336);
  assert.equal(recommendScanInterval(c("insufficient", null)), null);
  assert.equal(recommendScanInterval(null), null);
});

const weekly = (section: string, count: number, endDaysAgo: number): PublishingRow[] =>
  Array.from({ length: count }, (_, i) => ({ section, item: `${section}-${i}`, checkedAt: "2026-11-22T05:00:00Z", date: new Date(NOW.getTime() - (endDaysAgo + (count - 1 - i) * 7) * 86_400_000).toISOString().slice(0, 10) }));
const source = (id: string, url: string, cadenceHours = 168, enabled = true): ScanSource => ({ id, companyId: "co", companyName: "Acme", label: id, canonicalUrl: url, cadenceHours, enabled });

test("the report shortens, lengthens, keeps, leaves hand-set intervals alone and says when it cannot tell", () => {
  const rows = new Map([["co", [
    ...weekly("https://a.com/daily", 20, 1).map((r, i) => ({ ...r, date: new Date(NOW.getTime() - (1 + (19 - i)) * 86_400_000).toISOString().slice(0, 10) })),
    ...weekly("https://a.com/monthly", 8, 3).map((r, i) => ({ ...r, date: new Date(NOW.getTime() - (3 + (7 - i) * 30) * 86_400_000).toISOString().slice(0, 10) })),
    ...weekly("https://a.com/fortnightly", 8, 2).map((r, i) => ({ ...r, date: new Date(NOW.getTime() - (2 + (7 - i) * 14) * 86_400_000).toISOString().slice(0, 10) })),
  ]]]);
  const items = buildScanRecommendations([
    source("daily", "https://a.com/daily"), source("monthly", "https://a.com/monthly"), source("fortnightly", "https://a.com/fortnightly"),
    source("hand", "https://a.com/daily", 72), source("none", "https://a.com/none"), source("off", "https://a.com/daily", 168, false),
  ], rows, NOW);
  const by = Object.fromEntries(items.map((item) => [item.sourceId, item]));
  assert.deepEqual([by.daily.action, by.daily.recommendedHours], ["shorten", 24]);
  assert.deepEqual([by.monthly.action, by.monthly.recommendedHours], ["lengthen", 360]);
  assert.deepEqual([by.fortnightly.action, by.fortnightly.recommendedHours], ["keep", 168], "a fortnightly publisher is already scanned weekly");
  assert.equal(by.hand.action, "kept_manual");
  assert.equal(by.none.action, "no_data");
  assert.equal(by.off, undefined, "a disabled source is not reported");
  assert.equal(items[0].action, "shorten", "changes come first");
  assert.equal(scansPerMonthChange(items), 23.4, "4.3 -> 30 scans a month for the daily one (+25.7), 4.3 -> 2 for the monthly one (-2.3)");
});
