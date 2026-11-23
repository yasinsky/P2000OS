import assert from "node:assert/strict";
import test from "node:test";
import { wordingMateriality } from "../lib/text-diff";

const verdict = (a: string, b: string) => wordingMateriality(a, b).verdict;

test("a proofread of the same claim is reworded, not a change", () => {
  assert.equal(
    verdict(
      "The Reportl Academy offers a resources hub with guides, video tutorials, a user guide, a training plan, FAQs, community support and bespoke production support.",
      "The Reportl Academy is a resources hub offering guides, video tutorials, a user guide, a training plan, FAQs, community support and bespoke production support.",
    ),
    "reworded",
  );
  assert.equal(verdict("Reportl provides guides.", "Reportl is providing guides."), "reworded");
  assert.equal(verdict("Reportl offers guides", "reportl offers guides!"), "same");
});

test("numbers, names, negations and swapped parties are changes", () => {
  assert.deepEqual(wordingMateriality("Reportl offers a plan at $49 per month.", "Reportl offers a plan at $59 per month."), { verdict: "changed", moved: ["$49", "$59"] });
  assert.equal(verdict("Reportl launched Atlas 4.", "Reportl launched Atlas 5."), "changed");
  assert.deepEqual(wordingMateriality("Reportl integrates with Workday.", "Reportl integrates with Workday and SAP."), { verdict: "changed", moved: ["SAP"] });
  assert.deepEqual(wordingMateriality("Reportl supports SSO.", "Reportl does not support SSO.").moved, ["not"]);
  assert.equal(verdict("Reportl acquired Acme.", "Acme acquired Reportl."), "changed", "the same words in a different role are a different claim");
});

test("a different word for the same idea is left to a person", () => {
  assert.equal(verdict("Reportl is trusted by banks.", "Reportl is used by banks."), "changed");
});
