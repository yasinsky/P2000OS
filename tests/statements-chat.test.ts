import assert from "node:assert/strict";
import test from "node:test";
import { answerEvidenceQuestion, validateEvidenceChatOutput } from "../lib/competitive-intelligence/evidence-chat";
import { deriveStatements, evidenceIdOf, splitStatements } from "../lib/statements";

const content = [
  "# Pricing update",
  "",
  "**From:** Tangelo Marketing <marketing@tangelo-software.com>",
  "**Date:** 2026-09-01",
  "",
  "We launch a new pricing tier for growing teams this quarter. Security is included in every plan we sell.",
  "- Short.",
  "> Onboarding takes under ten minutes for every new customer team.",
  "We launch a new pricing tier for growing teams this quarter.",
].join("\n");

test("statements are sentence-level excerpts without headings, metadata or duplicates", () => {
  assert.deepEqual(splitStatements(content), [
    "We launch a new pricing tier for growing teams this quarter.",
    "Security is included in every plan we sell.",
    "Onboarding takes under ten minutes for every new customer team.",
  ].filter((text) => text.length >= 40));
});

test("each statement carries a stable id and its own themes", () => {
  const statements = deriveStatements([{ id: "ev1", companyId: "c", companyName: "Tangelo", title: "Pricing update", content }]);
  assert.equal(statements[0].id, "ev1#0");
  assert.equal(evidenceIdOf(statements[0].id), "ev1");
  assert.ok(statements[0].themes.includes("pricing"));
  assert.equal(evidenceIdOf("nohash"), null);
});

test("chat answers only with citations from the supplied statements", () => {
  const allowed = new Set(["ev1#0"]);
  assert.deepEqual(validateEvidenceChatOutput({ answer: " Tangelo added a tier. ", citations: ["ev1#0", "ev1#0"] }, allowed), { answer: "Tangelo added a tier.", citations: ["ev1#0"] });
  assert.equal(validateEvidenceChatOutput({ answer: "x", citations: ["other#1"] }, allowed), null);
  assert.equal(validateEvidenceChatOutput({ answer: "", citations: [] }, allowed), null);
});

test("an empty scope never calls the model", async () => {
  const router = { execute: async () => { throw new Error("must not be called"); } };
  const result = await answerEvidenceQuestion("Anything?", [], { router: router as never });
  assert.equal(result.status, "unresolved");
  assert.equal(result.taskId, null);
});

test("a completed model answer is returned with its citations; a bad one is unresolved", async () => {
  const statements = deriveStatements([{ id: "ev1", companyId: "c", companyName: "Tangelo", title: "Pricing update", content }]);
  const good = { execute: async () => ({ status: "completed", taskId: "t1", output: { answer: "Tangelo added a pricing tier.", citations: ["ev1#0"] } }) };
  const ok = await answerEvidenceQuestion("How does pricing differ?", statements, { router: good as never, id: () => "t1" });
  assert.deepEqual([ok.status, ok.citations, ok.taskId], ["completed", ["ev1#0"], "t1"]);
  const bad = { execute: async () => ({ status: "completed", taskId: "t2", output: { answer: "Made up", citations: ["invented#9"] } }) };
  const refused = await answerEvidenceQuestion("?", statements, { router: bad as never });
  assert.equal(refused.status, "unresolved");
  assert.deepEqual(refused.citations, []);
});

test("wrapped lines are rejoined and mail boilerplate is dropped", () => {
  const wrapped = [
    "Data governance frameworks that help mitigate liability and drive",
    "better decisions are now a board-level topic for finance teams.",
    "",
    "To view this email as a web page, click here to open it in your browser.",
    "underneath the surface there is more to say about this particular topic here.",
    "- Security is included in every plan we sell to enterprise customers.",
  ].join("\n");
  assert.deepEqual(splitStatements(wrapped), [
    "Data governance frameworks that help mitigate liability and drive better decisions are now a board-level topic for finance teams.",
    "Security is included in every plan we sell to enterprise customers.",
  ]);
});
