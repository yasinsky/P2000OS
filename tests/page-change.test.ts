import assert from "node:assert/strict";
import test from "node:test";
import { classifyPageChange } from "../lib/competitive-intelligence/page-change";

const page = (...lines: string[]) => lines.join("\n");
const ACADEMY = "The Reportl Academy offers a resources hub with guides, video tutorials, a user guide, a training plan, FAQs and community support.";
const PRICING = "Reportl plans start at $49 per month for up to five users.";

test("an identical page is no change", () => {
  const same = page(ACADEMY, PRICING);
  assert.equal(classifyPageChange(same, same).materiality, "none");
});

test("a proofread paragraph is cosmetic and the rest is unchanged", () => {
  const next = page(ACADEMY.replace("offers a resources hub with", "is a resources hub offering"), PRICING);
  assert.deepEqual(classifyPageChange(page(ACADEMY, PRICING), next), {
    materiality: "cosmetic", unchanged: 1, cosmetic: 1, substantive: 0, added: 0, removed: 0, truncated: false,
  });
});

test("a changed price is substantive even beside a proofread", () => {
  const next = page(ACADEMY.replace("offers a resources hub with", "is a resources hub offering"), PRICING.replace("$49", "$59"));
  const change = classifyPageChange(page(ACADEMY, PRICING), next);
  assert.equal(change.materiality, "substantive");
  assert.equal(change.cosmetic, 1);
  assert.equal(change.substantive, 1);
});

test("a new or dropped paragraph is structural, and reordering paragraphs is not a change", () => {
  const added = classifyPageChange(page(ACADEMY), page(ACADEMY, "Reportl now integrates with Workday and SAP for payroll reporting."));
  assert.equal(added.materiality, "structural");
  assert.equal(added.added, 1);
  const dropped = classifyPageChange(page(ACADEMY, PRICING), page(ACADEMY));
  assert.equal(dropped.materiality, "structural");
  assert.equal(dropped.removed, 1);
  assert.equal(classifyPageChange(page(ACADEMY, PRICING), page(PRICING, ACADEMY)).materiality, "none");
});
