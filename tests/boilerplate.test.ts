import assert from "node:assert/strict";
import test from "node:test";
import { lineKey, pageLineKeys, withoutRepeatedLines } from "../lib/competitive-intelligence/boilerplate";

test("case, spacing and punctuation do not make a different line; short lines never count", () => {
  assert.equal(lineKey("Pricing"), null);
  assert.equal(lineKey("This content was generated using AI and reviewed by experts."), lineKey("this  content was generated using AI, and reviewed by experts"));
});

test("spans already carried by earlier pages are dropped and the rest keep their order", () => {
  const seen = pageLineKeys(["Intro\nThis content was generated using AI and reviewed by experts before publication."]);
  const spans = [{ text: "A new fact about the product launch in Germany." }, { text: "This content was generated using AI and reviewed by experts before publication." }, { text: "Short line" }];
  assert.deepEqual(withoutRepeatedLines(spans, seen).map((span) => span.text), ["A new fact about the product launch in Germany.", "Short line"]);
});
