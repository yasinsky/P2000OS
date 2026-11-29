import assert from "node:assert/strict";
import test from "node:test";
import { USABLE_LABEL, detectErrorPage, looksLikeErrorPage } from "../lib/competitive-intelligence/capture-quality";
import { filePreparationStatus } from "../lib/dataset-files";

const long = "Workiva helps organisations report with confidence. ".repeat(80);

test("short error and challenge pages are detected", () => {
  assert.ok(detectErrorPage({ title: "404 | Workiva", text: "Sorry, we could not find that page. Return to the homepage." }));
  assert.ok(detectErrorPage({ title: "Access denied", text: "You do not have permission." }));
  assert.ok(detectErrorPage({ title: "Home", text: "Just a moment... verify you are human. Checking your browser." }));
  assert.ok(detectErrorPage({ title: "Page not found", text: "" }));
});

test("real pages are not flagged, even when they mention 404", () => {
  assert.equal(detectErrorPage({ title: "Pricing and plans", text: long }), null);
  assert.equal(detectErrorPage({ title: "How we fixed our 404 handling", text: long }), null);
  assert.equal(detectErrorPage({ title: "Release notes", text: "Fixed a 404 on the settings page. ".repeat(60) }), null);
});

test("a person's check overrides the detector", () => {
  const page = { title: "404 | Workiva", text: "Not found." };
  assert.ok(looksLikeErrorPage(page));
  assert.equal(looksLikeErrorPage({ ...page, labels: [USABLE_LABEL] }), null);
});

test("an error page needs attention instead of reading as Text ready", () => {
  assert.equal(filePreparationStatus(null, true, true), "Looks like an error page");
  assert.equal(filePreparationStatus(null, true, false), "Text ready");
  assert.equal(filePreparationStatus("failed", true, true), "Failed");
});
