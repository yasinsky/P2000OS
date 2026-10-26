import assert from "node:assert/strict";
import test from "node:test";
import { DATASET_TABS, datasetHref, filterByScope } from "../lib/dataset-view";
import { resolveView } from "../lib/dashboard-format";

const companies = [{ id: "a", name: "Acme" }, { id: "b", name: "Bolt" }, { id: "c", name: "Cirrus" }];
const rows = [{ companyId: "a" }, { companyId: "b" }, { companyId: "c" }, { companyId: "archived" }];

test("dataset links carry only the non-default query parameters", () => {
  assert.equal(datasetHref({ tab: "companies" }), "/dataset?tab=companies");
  assert.equal(datasetHref({ tab: "companies", category: "industry_governance", showArchived: true }), "/dataset?tab=companies&category=industry_governance&showArchived=1");
  assert.equal(datasetHref({ tab: "sources", category: "competitor", showArchived: false, scope: "a,b" }), "/dataset?tab=sources&scope=a%2Cb");
});

test("Dataset includes Regulators without removing existing tabs", () => {
  assert.deepEqual(DATASET_TABS, ["files", "companies", "sources", "personas", "regulators"]);
  assert.equal(resolveView(DATASET_TABS, "regulators"), "regulators");
  assert.equal(datasetHref({ tab: "regulators", scope: "a,b" }), "/dataset?tab=regulators&scope=a%2Cb");
});

test("scope filters rows, but 'all' keeps everything including archived companies", () => {
  assert.equal(filterByScope(rows, (row) => row.companyId, undefined, companies).length, 4);
  assert.deepEqual(filterByScope(rows, (row) => row.companyId, "b,c", companies).map((row) => row.companyId), ["b", "c"]);
  assert.deepEqual(filterByScope(rows, (row) => row.companyId, "others", companies).map((row) => row.companyId), ["a", "b", "c"]);
  assert.deepEqual(filterByScope(rows, (row) => row.companyId, "unknown", companies), []);
});
