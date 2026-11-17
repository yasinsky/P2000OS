import assert from "node:assert/strict";
import test from "node:test";
import { claimKey, claimSimilarity, claimTokens, classifyClaim, dateGapDays } from "../lib/competitive-intelligence/claim-key";
import { validateEventCandidates } from "../lib/competitive-intelligence/event-extraction";
import { buildCompanyProfileEvidenceSpans } from "../lib/competitive-intelligence/profile-scan";

const ev = (id: string, eventDate: string, description: string, eventType = "feature_announcement", datePrecision = "day") => ({ id, eventDate, description, eventType, datePrecision });

test("claim tokens ignore filler, case and plurals; the key is stable under reordering", () => {
  assert.deepEqual(claimTokens("Acme announces new Atlas 4 reporting engines"), ["acme", "atlas", "engine", "reporting", "4"].sort());
  assert.equal(claimKey("release", "Atlas 4 ships with a reporting engine"), claimKey("release", "The reporting engine ships with Atlas 4"));
  assert.notEqual(claimKey("release", "Atlas 4 ships"), claimKey("funding", "Atlas 4 ships"));
  assert.equal(claimSimilarity(claimTokens("Acme raised a Series C round"), claimTokens("Series C round raised by Acme")), 1);
  assert.ok(claimSimilarity(claimTokens("Atlas 4 ships"), claimTokens("Atlas 5 ships")) < 0.7, "a version number is part of the claim");
});

test("dateGapDays treats a month as containing its days", () => {
  assert.equal(dateGapDays({ eventDate: "2026-03-12", datePrecision: "day" }, { eventDate: "2026-03", datePrecision: "month" }), 0);
  assert.equal(dateGapDays({ eventDate: "2026-03-12", datePrecision: "day" }, { eventDate: "2026-03-20", datePrecision: "day" }), 8);
  assert.equal(dateGapDays({ eventDate: "2026-02-27", datePrecision: "day" }, { eventDate: "2026-03", datePrecision: "month" }), 2);
});

test("classifyClaim: new, repeat, update, and publication dates never make an update", () => {
  const stored = [ev("a", "2026-03-12", "Acme launched the Atlas reporting engine"), ev("b", "2026-03-12", "Acme added single sign-on support")];
  const at = (eventDate: string, description: string, dateSource: "excerpt" | "metadata" = "excerpt", eventType = "feature_announcement") =>
    classifyClaim({ eventType, eventDate, datePrecision: "day", description, dateSource }, stored);
  assert.deepEqual(at("2026-03-12", "Acme introduced audit log exports"), { relation: "new" }, "another feature the same day is a different claim");
  assert.deepEqual(at("2026-03-13", "Atlas reporting engine launched by Acme"), { relation: "repeat", relatedId: "a" });
  assert.deepEqual(at("2026-04-20", "Atlas reporting engine now available from Acme"), { relation: "update", relatedId: "a" });
  assert.deepEqual(at("2026-04-20", "Atlas reporting engine now available from Acme", "metadata"), { relation: "repeat", relatedId: "a" });
  assert.deepEqual(at("2026-09-01", "Atlas reporting engine launched by Acme"), { relation: "new" }, "far apart is a separate occurrence");
  assert.deepEqual(at("2026-03-12", "Atlas reporting engine launched by Acme", "excerpt", "release"), { relation: "new" }, "a different type is a different claim");
});

function candidates(descriptions: Array<[string, string]>, existing: ReturnType<typeof ev>[], date = "2026-03-12") {
  const evidence = [{ id: "e1", title: "t", canonicalUrl: "https://acme.com/n", publishedAt: null, normalizedContent: "On 12 March 2026 Acme shipped several things for customers across the whole of Europe." }];
  const spans = buildCompanyProfileEvidenceSpans(evidence);
  const output = { events: descriptions.map(([eventType, description]) => ({
    eventType, appearanceRole: null, eventDate: date, datePrecision: "day", description, context: null, confidence: 80, rationale: "r",
    evidence: [{ evidenceId: "e1", evidenceSpanId: spans[0].evidenceSpanId }],
  })) };
  return validateEventCandidates(output, { evidence, spans, existing: existing as never });
}

test("two different features announced the same day both survive; a reworded repeat of a stored event does not", () => {
  const out = candidates([
    ["feature_announcement", "Acme launched the Atlas reporting engine"],
    ["feature_announcement", "Acme added single sign-on support"],
    ["feature_announcement", "Atlas reporting engine launched by Acme"],
  ], []);
  assert.equal(out.candidates.length, 2, "the third restates the first");
  assert.deepEqual(out.rejections.map((item) => item.code), ["DUPLICATE_EVENT"]);
  assert.ok(out.candidates.every((item) => item.relation === "new" && item.claimKey));

  const stored = candidates([["feature_announcement", "Atlas reporting engine launched by Acme"]], [ev("old", "2026-03-12", "Acme launched the Atlas reporting engine")]);
  assert.equal(stored.candidates.length, 0);
  assert.equal(stored.rejections[0].existingEventId, "old");
});

test("a similar claim well apart in time is kept and linked as an update", () => {
  // The date 2026-03-12 is stated in the cited excerpt; the stored event is two months earlier.
  const out = candidates([["feature_announcement", "Atlas reporting engine launched by Acme"]], [ev("old", "2026-01-05", "Acme launched the Atlas reporting engine")]);
  assert.equal(out.candidates.length, 1);
  assert.equal(out.candidates[0].relation, "update");
  assert.equal(out.candidates[0].relatedEventId, "old");
});
