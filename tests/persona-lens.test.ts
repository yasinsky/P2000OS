import assert from "node:assert/strict";
import test from "node:test";
import { lensBoost, lensMatches, personaTerms } from "../lib/personas/lens";
import type { Persona } from "../lib/personas/types";

const persona = {
  id: "p", title: "CFO", roleGroup: "Finance executive", hypothesis: false,
  summary: "Leader accountable for external reporting, investor readiness and compliance.",
  primaryPainPoint: "Reporting deadlines and compliance risk", primaryValueAngle: "Audit-ready reporting",
  roleInBuyingProcess: [], stakeholders: [], icp: { segment: "", companyCharacteristics: {}, salesNotes: {}, localizedVariations: [] },
  purchaseCycle: [], proposals: [], revision: 1, createdAt: "", updatedAt: "",
  blocks: [
    { id: "b1", category: "priorities", title: "Board confidence", content: "Wants defensible numbers for the board.", sources: [{ documentId: "d1" }], confidence: "high", lastUpdated: "", status: "baseline" },
    { id: "b2", category: "priorities", title: "Unsourced", content: "Wants zeppelins.", sources: [{ documentId: "needs-source" }], confidence: "low", lastUpdated: "", status: "needs_review" },
  ],
} as unknown as Persona;

test("terms come from the persona and exclude unsourced claims and filler words", () => {
  const terms = personaTerms(persona);
  assert.ok(terms.includes("reporting"));
  assert.ok(terms.includes("compliance"));
  assert.ok(terms.includes("board"));
  assert.ok(!terms.includes("zeppelins"));
  assert.ok(!terms.includes("about"));
  assert.equal(terms[0], "reporting");
});

test("matches are whole words and the boost is capped", () => {
  const terms = personaTerms(persona);
  assert.deepEqual(lensMatches(terms, "New compliance dashboards for Reporting"), ["reporting", "compliance"].filter((t) => terms.includes(t)).sort((a, b) => terms.indexOf(a) - terms.indexOf(b)));
  assert.deepEqual(lensMatches(terms, "Nothing relevant here"), []);
  assert.equal(lensBoost(["a", "b"]), 6);
  assert.equal(lensBoost(Array.from({ length: 20 }, (_, i) => String(i))), 15);
});
