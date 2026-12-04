import assert from "node:assert/strict";
import test from "node:test";
import { addProposal } from "../lib/personas/knowledge";
import { buildPersonaPrefill, proposalsFromEvidence, suggestPersonas, type PrefillSignal } from "../lib/personas/signal-prefill";
import type { Persona } from "../lib/personas/types";

const persona = (id: string, title: string, extra: Partial<Persona> = {}): Persona => ({
  id, title, roleGroup: "Finance executive", summary: "Accountable for external reporting, audit readiness and board confidence.",
  roleInBuyingProcess: [], primaryPainPoint: "Reporting errors and audit gaps", primaryValueAngle: "Audit-ready reporting with traceability", stakeholders: [],
  hypothesis: false, icp: { segment: "", companyCharacteristics: {}, salesNotes: {}, localizedVariations: [] }, purchaseCycle: [], blocks: [], proposals: [], revision: 1,
  createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", ...extra,
});
const signal = (overrides: Partial<PrefillSignal> = {}): PrefillSignal => ({
  id: "sig1", statement: "Northwind sells audit-ready reporting with traceability to CFOs preparing for the board.", claimType: 2, confidence: 82,
  evidence: [{ evidenceId: "ev-a", evidenceTitle: "Pricing page", excerpt: "Audit-ready reporting for CFOs." }, { evidenceId: "ev-b", excerpt: "Traceable numbers." }],
  relations: [], ...overrides,
});

test("a signal becomes an editable proposal: its statement, its exact quote, a mapped relation and confidence, and what to check", () => {
  const prefill = buildPersonaPrefill(signal(), "ev-b")!;
  assert.deepEqual([prefill.evidenceId, prefill.excerpt], ["ev-b", "Traceable numbers."], "quotes the evidence the person came from");
  assert.equal(prefill.after, "Northwind sells audit-ready reporting with traceability to CFOs preparing for the board.");
  assert.deepEqual([prefill.kind, prefill.confidence, prefill.category], ["observation", "high", "challenges"]);
  assert.ok(prefill.title.length <= 80);
  assert.ok(prefill.notes.some((note) => /topic is a guess/i.test(note)), "says what is a guess");
  assert.equal(buildPersonaPrefill(signal(), "ev-unknown")!.evidenceId, "ev-a", "falls back to the signal's first citation");
  assert.equal(buildPersonaPrefill(signal({ claimType: 4, confidence: 35 }))!.kind, "inference");
  assert.equal(buildPersonaPrefill(signal({ claimType: 4, confidence: 35 }))!.confidence, "low");
  assert.equal(buildPersonaPrefill(signal({ evidence: [{ evidenceId: "e", excerpt: "  " }] })), null, "nothing to quote means nothing to prefill");
  const long = buildPersonaPrefill(signal({ statement: `${"word ".repeat(40)}end` }))!;
  assert.ok(long.title.length <= 81 && long.title.endsWith("…"));
});

test("the persona a signal concerns is suggested: its own link first, then terms the persona uses; archived and weak matches are not", () => {
  const cfo = persona("cfo", "CFO, Martha");
  const marketing = persona("mkt", "Marketing lead", { roleGroup: "Brand", summary: "Campaigns and creative.", primaryPainPoint: "Brand consistency", primaryValueAngle: "Faster launches" });
  const archived = persona("old", "Former CFO", { archivedAt: "2026-10-01T00:00:00.000Z" });
  const linked = suggestPersonas(signal({ relations: [{ relationType: "persona", value: "Marketing lead", refId: "mkt" }] }), [cfo, marketing, archived]);
  assert.deepEqual(linked.map((item) => item.personaId), ["mkt", "cfo"], "the linked persona leads");
  assert.match(linked[0].reason, /already linked/);
  assert.match(linked[1].reason, /mentions .*audit/);
  assert.deepEqual(suggestPersonas(signal({ statement: "Northwind opens an office in Lisbon." }), [cfo, marketing]), [], "one stray word is not a match");
  assert.equal(suggestPersonas(signal(), [archived]).length, 0);
});

test("proposals made from a piece of evidence report where they stand and what that changes", () => {
  const cfo = persona("cfo", "CFO, Martha");
  const proposed = addProposal(cfo, { blockId: null, category: "challenges", title: "Audit trail", after: "CFOs want an audit trail.", confidence: "medium", kind: "observation", sourceTitle: "Pricing page", sourceUrl: "", excerpt: "Audit-ready reporting", evidenceId: "ev-a", revision: 1 } as never, "p1", "2026-12-01T00:00:00.000Z");
  const decided = { ...proposed, proposals: proposed.proposals.map((item) => ({ ...item, status: "accepted" as const, decidedAt: "2026-12-02T00:00:00.000Z" })) };
  const other = persona("mkt", "Marketing lead");
  assert.deepEqual(proposalsFromEvidence([proposed, other], "ev-a").map((item) => [item.title, item.status]), [["Audit trail", "pending"]]);
  assert.match(proposalsFromEvidence([proposed], "ev-a")[0].effect, /Nothing in the persona has changed yet/);
  assert.match(proposalsFromEvidence([decided], "ev-a")[0].effect, /now shared knowledge/);
  assert.deepEqual(proposalsFromEvidence([proposed], "ev-other"), []);
});
