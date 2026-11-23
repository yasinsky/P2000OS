import assert from "node:assert/strict";
import test from "node:test";
import { changedShare, classifyPageChange } from "../lib/competitive-intelligence/page-change";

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
  const dropped = classifyPageChange(page(ACADEMY, "Join our weekly newsletter for product updates and launch notes."), page(ACADEMY));
  assert.equal(dropped.materiality, "structural");
  assert.equal(dropped.removed, 1);
  assert.equal(classifyPageChange(page(ACADEMY, PRICING), page(ACADEMY)).materiality, "substantive", "a dropped price is news, not layout");
  assert.equal(classifyPageChange(page(ACADEMY, PRICING), page(PRICING, ACADEMY)).materiality, "none");
});

test("short lines are not paired on a shared word; a changed number in one still counts as news", () => {
  const rename = classifyPageChange(page(ACADEMY, "Contact us"), page(ACADEMY, "Contact Support"));
  assert.deepEqual([rename.materiality, rename.added, rename.removed, rename.substantive], ["structural", 1, 1, 0], "two different short lines, not one edited line");
  const dates = classifyPageChange(page(ACADEMY, "February 02, 2026"), page(ACADEMY, "November 05, 2026"));
  assert.equal(dates.materiality, "substantive", "a new dated line is news");
  assert.equal(classifyPageChange(page(ACADEMY, "0 month"), page(ACADEMY, "6 month")).materiality, "substantive");
});

test("a rewritten section is a drop and an add, not an edit of an unrelated paragraph", () => {
  const change = classifyPageChange(
    page(ACADEMY, "You stay in control of the work. With Workiva, AI is built into the environment where trusted data lives."),
    page(ACADEMY, "Agents that work the way you do. Run a purpose-built agent against a common workflow."),
  );
  assert.deepEqual([change.substantive, change.added, change.removed], [0, 1, 1]);
});

test("changedShare tells a one-line tweak from a rewrite", () => {
  assert.equal(changedShare({ unchanged: 9, cosmetic: 0, substantive: 1, added: 0, removed: 0 }), 0.1);
  assert.equal(changedShare({ unchanged: 1, cosmetic: 0, substantive: 0, added: 4, removed: 5 }), 0.9);
  assert.equal(changedShare({ unchanged: 0, cosmetic: 0, substantive: 0, added: 0, removed: 0 }), 0);
});
