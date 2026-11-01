import assert from "node:assert/strict";
import test from "node:test";
import { validRelevanceResults } from "../lib/competitive-intelligence/feature-relevance";
import { findRegulations, regulationCandidates, topRelationValues } from "../lib/competitive-intelligence/regulation-candidates";
import { correctionCount, noCorrections, signalPromptInput } from "../lib/competitive-intelligence/signal-extraction";
import { TOPICS } from "../lib/personas/types";

test("named regulations are found; ordinary words are not", () => {
  const names = (text: string) => findRegulations(text).map((item) => item.name);
  assert.deepEqual(names("Adds ESEF tagging and IFRS 18 support for the CSRD."), ["ESEF", "IFRS 18", "CSRD"]);
  assert.deepEqual(names("Complies with the Corporate Sustainability Reporting Directive."), ["Corporate Sustainability Reporting Directive"]);
  assert.deepEqual(names("We build reporting software for finance teams."), []);
});

test("candidates rank by how many companies mention them and skip decided ones", () => {
  const signals = [
    { statement: "ESEF tagging", companyName: "A" }, { statement: "ESEF filing", companyName: "B" },
    { statement: "CSRD reports", companyName: "A" }, { statement: "CSRD and SOX", companyName: "A" },
    { statement: "SOX controls", companyName: "A" },
  ];
  const result = regulationCandidates(signals, new Set(["sox"]));
  assert.deepEqual(result.map((item) => [item.name, item.mentions, item.companies.length]), [["ESEF", 2, 2], ["CSRD", 2, 1]]);
});

test("relation rollups count values of one type", () => {
  const relations = (...pairs: string[][]) => ({ relations: pairs.map(([relationType, value]) => ({ relationType, value })) });
  assert.deepEqual(topRelationValues([relations(["geography", "EU"]), relations(["geography", "EU"], ["geography", "UK"], ["persona", "CFO"])], "geography"), [{ value: "EU", count: 2 }, { value: "UK", count: 1 }]);
});

test("relevance output keeps only known ids and levels", () => {
  assert.deepEqual(validRelevanceResults({ results: [{ id: "a", relevance: "direct" }, { id: "b", relevance: "maybe" }, { id: "x", relevance: "noise" }] }, new Set(["a", "b"])), [{ id: "a", relevance: "direct" }]);
  assert.deepEqual(validRelevanceResults(null, new Set(["a"])), []);
});

test("past corrections reach the Signal prompt and are counted", () => {
  const corrections = { rejected: ["Not a signal"], edited: [{ from: "x", to: "y" }], notes: ["Pricing is list price"] };
  const input = signalPromptInput({ acceptedSignals: [], personas: [], eventIds: null, corrections });
  assert.deepEqual(input.pastCorrections, corrections);
  assert.equal(correctionCount(corrections), 3);
  assert.equal(correctionCount(noCorrections()), 0);
});

test("personas can hold the spec's dimensions", () => {
  for (const topic of ["socio_economic", "business_priorities", "jobs_to_be_done"]) assert.ok(topic in TOPICS);
});
