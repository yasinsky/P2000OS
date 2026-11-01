import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { distinctJurisdictions, filterUpdates, legacyRegulatorsHref, newCountsByRegulator, regulatorExamplePrompts, regulatorsHref, sortUpdates } from "../lib/regulators-view";
import type { CiGovernanceUpdate } from "../lib/competitive-intelligence/types";

test("regulator example prompts preserve the regulator's name", () => {
  assert.deepEqual(regulatorExamplePrompts("ESMA"), [
    "What did ESMA say and do in the past 6 months that affects Swedish companies?",
    "Which consultations or deadlines from ESMA are coming up?",
    "What changed in ESMA's standards or guidance recently?",
  ]);
});

test("regulator highlights builds for browsers without server-only dependencies", async () => {
  await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      minify: false,
      rolldownOptions: {
        input: fileURLToPath(new URL("../components/rail/regulator-highlights.tsx", import.meta.url)),
      },
    },
  });
});

function update(overrides: Partial<CiGovernanceUpdate> & { evidenceId: string }): CiGovernanceUpdate {
  return {
    companyId: "eda", companyName: "EDA", title: overrides.evidenceId, publishedAt: "2026-09-01T00:00:00Z", retrievedAt: "2026-09-02T00:00:00Z",
    originalUrl: null, sourceLabel: null, isOfficialSource: true, reviewStatus: "new", impact: null, insightId: null, summary: null,
    effectiveDate: null, jurisdiction: null, applicability: null, complianceType: null, implications: [], categories: [], ...overrides,
  };
}

const updates = [
  update({ evidenceId: "a", impact: "low", jurisdiction: "EU", complianceType: "guidance" }),
  update({ evidenceId: "b", companyId: "ffs", companyName: "FFS", reviewStatus: "assessed", impact: "high", jurisdiction: "Germany", complianceType: "mandatory" }),
  update({ evidenceId: "c", reviewStatus: "archived", jurisdiction: "EU" }),
  update({ evidenceId: "d", reviewStatus: "under_review", impact: "high", publishedAt: "2026-10-01T00:00:00Z" }),
];

test("archived updates are hidden unless asked for or filtered to", () => {
  assert.deepEqual(filterUpdates(updates, {}).map((item) => item.evidenceId), ["a", "b", "d"]);
  assert.deepEqual(filterUpdates(updates, { showArchived: true }).map((item) => item.evidenceId), ["a", "b", "c", "d"]);
  assert.deepEqual(filterUpdates(updates, { status: "archived" }).map((item) => item.evidenceId), ["c"]);
});

test("filters combine and 'unset' impact matches updates without one", () => {
  assert.deepEqual(filterUpdates(updates, { impact: "high" }).map((item) => item.evidenceId), ["b", "d"]);
  assert.deepEqual(filterUpdates(updates, { impact: "unset", showArchived: true }).map((item) => item.evidenceId), ["c"]);
  assert.deepEqual(filterUpdates(updates, { compliance: "mandatory", jurisdiction: "Germany" }).map((item) => item.evidenceId), ["b"]);
  assert.deepEqual(filterUpdates(updates, { regulator: "ffs" }).map((item) => item.evidenceId), ["b"]);
});

test("new counts, jurisdictions and ordering", () => {
  assert.deepEqual([...newCountsByRegulator(updates)], [["eda", 1]]);
  assert.deepEqual(distinctJurisdictions(updates), ["EU", "Germany"]);
  assert.deepEqual(sortUpdates(updates).map((item) => item.evidenceId), ["a", "d", "b", "c"]);
});

test("regulator links carry only set filters", () => {
  assert.equal(regulatorsHref({}), "/dataset?tab=regulators");
  assert.equal(regulatorsHref({ regulator: "eda", impact: "unset", showArchived: true, update: "x", scope: "a,b" }), "/dataset?tab=regulators&regulator=eda&impact=unset&showArchived=1&update=x&scope=a%2Cb");
});

test("legacy regulator links preserve all supported filters and selected update without overriding Dataset tab", () => {
  const href = legacyRegulatorsHref({
    regulator: "eda", status: "under_review", impact: "high", compliance: "mandatory",
    jurisdiction: "EU & Sweden", showArchived: "1", update: ["update-a", "update-b"], scope: "c1,c2",
    tab: "files", returnTo: "https://outside.example", ignored: "value",
  });
  const params = new URL(href, "https://test").searchParams;
  assert.equal(params.get("tab"), "regulators");
  assert.equal(params.get("regulator"), "eda");
  assert.equal(params.get("status"), "under_review");
  assert.equal(params.get("impact"), "high");
  assert.equal(params.get("compliance"), "mandatory");
  assert.equal(params.get("jurisdiction"), "EU & Sweden");
  assert.equal(params.get("showArchived"), "1");
  assert.equal(params.get("update"), "update-a");
  assert.equal(params.get("scope"), "c1,c2");
  assert.equal(params.has("returnTo"), false);
  assert.equal(params.has("ignored"), false);
  assert.equal(legacyRegulatorsHref({}), "/dataset?tab=regulators");
});
