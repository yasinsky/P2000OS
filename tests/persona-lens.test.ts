import assert from "node:assert/strict";
import test from "node:test";
import { lensBoost, lensMatches, personaTerms } from "../lib/personas/lens";
import type { Persona } from "../lib/personas/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadServerModule } from "./helpers/server-module";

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

test("lens controls render server-known selection, surface unavailable personas and describe page-specific limits", () => {
  function render(path: string, selectedId: string, personas = [{ id: "buyer", title: "Buyer" }]) {
    const { PersonaSelect } = loadServerModule<typeof import("../components/rail/persona-select")>("components/rail/persona-select.tsx", {
      "next/navigation": { useRouter: () => ({}), usePathname: () => path },
    });
    return renderToStaticMarkup(createElement(PersonaSelect, { personas, selectedId }));
  }
  const context = render("/context", "buyer");
  assert.match(context, /value="buyer" selected/);
  assert.match(context, /Reweights Thinking points/);
  assert.match(context, /does not filter Signals, Timeline or the map/);
  assert.match(context, /aria-describedby="persona-lens-effect"/);
  const statements = render("/exploration", "buyer");
  assert.match(statements, /Sorts Statements on this page/);
  assert.match(statements, /does not filter accepted Signals by persona/);
  const unavailable = render("/context", "archived", []);
  assert.match(unavailable, /value="archived" selected/);
  assert.match(unavailable, /Unavailable persona/);
  assert.match(unavailable, /No persona lens is applied/);
  assert.equal(render("/context", "", []), "");
});
