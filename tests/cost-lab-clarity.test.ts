import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  issueFingerprint,
  D1UsageRepository,
} from "../lib/d1-usage-repository";
import { rates } from "../lib/seed-data";
import {
  taskDisplayLabel,
  workflowDisplayLabel,
} from "../lib/cost-lab-workflow-label";

test("the Tavily basic rate is active, zero-valued, and explicitly marked as a free-tier placeholder", () => {
  const rate = rates.find((candidate) => candidate.model === "tavily-search-basic");
  assert.ok(rate);
  assert.equal(rate.status, "active");
  assert.equal(rate.unitRate, 0);
  assert.match(rate.sourceNote, /Free-tier placeholder rate/);
});

test("findRate resolves tavily-search-basic through the effective-dated D1 lookup", async () => {
  let bindings: unknown[] = [];
  const db = {
    prepare(sql: string) {
      assert.match(sql, /FROM rate_versions/);
      return {
        bind(...values: unknown[]) {
          bindings = values;
          return this;
        },
        async first() {
          return {
            id: "rate-tavily-search-basic-2026-08",
            provider: "tavily",
            providerName: "Tavily",
            model: "tavily-search-basic",
            name: "Tavily Search · Basic",
            billingUnit: "per credit",
            currency: "USD",
            inputRate: 0,
            cachedInputRate: 0,
            outputRate: 0,
            reasoningRate: 0,
            unitRate: 0,
            effectiveFrom: "2026-08-17",
            effectiveTo: null,
            sourceUrl: "https://docs.tavily.com/documentation/api-credits",
            sourceNote: "Free-tier placeholder rate.",
            sourceType: "manual",
            lastVerifiedAt: "2026-08-17",
            status: "active",
          };
        },
      };
    },
  } as unknown as D1Database;
  const repository = new D1UsageRepository(db);
  const rate = await repository.findRate(
    "tavily",
    "tavily-search-basic",
    "2026-08-31T12:00:00.000Z",
  );
  assert.equal(rate?.id, "rate-tavily-search-basic-2026-08");
  assert.equal(rate?.unitRate, 0);
  assert.deepEqual(bindings.slice(0, 3), [
    "tavily",
    "tavily-search-basic",
    "tavily-search-basic",
  ]);
});

test("missing-rate issue fingerprints group by type, provider, and model", () => {
  assert.equal(issueFingerprint({
    type: "Missing Rate",
    provider: "Tavily",
    model: "tavily-search-basic",
    workflow: "ci-company-profile-run-1",
  }), "missing rate|tavily|tavily-search-basic");
});

test("friendly workflow and task labels keep stored identifiers untouched", () => {
  assert.equal(
    workflowDisplayLabel("ci-company-profile-123", "Tangelo"),
    "Tangelo · Company profile analysis",
  );
  assert.equal(taskDisplayLabel("classify-page-change"), "Classify Page Change");
});

test("the forward migration carries issue occurrences, event links, and Tavily reconciliation", () => {
  const sql = readFileSync(
    new URL("../drizzle/0015_cost_lab_issue_deduplication.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /occurrence_count/);
  assert.match(sql, /issue_usage_events/);
  assert.match(sql, /issues_open_fingerprint_unique_idx/);
  assert.match(sql, /rate-tavily-search-basic-2026-08/);
  assert.match(sql, /calculation_status = 'estimated'/);
});
