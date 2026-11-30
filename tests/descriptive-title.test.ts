import assert from "node:assert/strict";
import test from "node:test";
import { descriptiveTitle, extractHtmlDocument } from "../lib/competitive-intelligence/content";
import { describeGradeCode, explainGrade, parseGrade } from "../lib/competitive-intelligence/grade-text";

test("a real page title is kept", () => {
  assert.equal(descriptiveTitle("  Pricing   and plans ", "https://www.example.com/pricing"), "Pricing and plans");
});

test("a title that says nothing is replaced by the page address", () => {
  assert.equal(descriptiveTitle("Untitled source", "https://www.example.com/"), "example.com");
  assert.equal(descriptiveTitle("", "https://example.com/blog/our-new-release.html"), "example.com · our new release");
  assert.equal(descriptiveTitle("Home", "https://example.com/products/"), "example.com · products");
});

test("a page without a title no longer reads Untitled source", () => {
  assert.equal(extractHtmlDocument("<html><body><p>Text</p></body></html>").title, "");
});

test("every grade can be explained in words", () => {
  assert.equal(describeGradeCode("C2"), "Company-owned media · self-description");
  assert.ok(explainGrade(parseGrade("A1")!).includes("Official record"));
  assert.equal(describeGradeCode("nonsense"), "nonsense");
});
