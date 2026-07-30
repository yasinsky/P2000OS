import assert from "node:assert/strict";
import test from "node:test";
import { calculateCost } from "../lib/cost-calculation";
import { rates } from "../lib/seed-data";

test("calculates token costs with fixed-point arithmetic", () => {
  const result = calculateCost(
    { inputTokens: 4_280, outputTokens: 380 },
    { ...rates[0], inputRate: 0.15, outputRate: 0.6 },
    9.42,
  );
  assert.equal(result.totalUsd, 0.00087);
  assert.equal(result.totalSek, 0.008195);
  assert.equal(result.components.length, 2);
});

test("calculates fixed-unit costs", () => {
  const firecrawl = rates.find((rate) => rate.provider === "firecrawl")!;
  const result = calculateCost({ searchCount: 7 }, firecrawl, 9.42);
  assert.equal(result.totalUsd, 0.07);
  assert.equal(result.totalSek, 0.6594);
});

test("calculates provider credit costs without mislabeling them as pages", () => {
  const scrapingBee = rates.find((rate) => rate.provider === "scrapingbee")!;
  const result = calculateCost(
    { pageCount: 1, creditCount: 5 },
    { ...scrapingBee, unitRate: 0.0002, status: "active" },
    9.42,
  );
  assert.equal(result.totalUsd, 0.001);
  assert.equal(result.components.length, 1);
  assert.equal(result.components[0].type, "credits");
  assert.equal(result.components[0].quantity, 5);
});

test("stores USD even when SEK conversion is unavailable", () => {
  const result = calculateCost({ inputTokens: 1_000_000 }, rates[0], null);
  assert.equal(result.totalUsd, 0.25);
  assert.equal(result.totalSek, null);
  assert.match(result.warnings.join(" "), /SEK conversion unavailable/);
});

test("missing rate returns an unresolved calculation", () => {
  const result = calculateCost({ inputTokens: 10_000 }, null, 9.42);
  assert.equal(result.status, "unresolved");
  assert.equal(result.totalUsd, null);
  assert.match(result.formula, /No matching rate/);
});
