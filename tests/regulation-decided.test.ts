import assert from "node:assert/strict";
import test from "node:test";
import { decidedRegulations, regulationCandidates, regulationSlug } from "../lib/competitive-intelligence/regulation-candidates";

const signals = [
  { statement: "We are ready for CSRD reporting.", companyName: "Acme" },
  { statement: "Our product supports CSRD and ESRS.", companyName: "Beta" },
];

test("a tracked name leaves the review list but keeps its research and mentions", () => {
  const slug = regulationSlug("CSRD");
  const decided = new Set([slug]);
  assert.equal(regulationCandidates(signals, decided).some((item) => item.slug === slug), false);
  const research = { summary: "EU sustainability reporting directive.", sources: [{ title: "EU", url: "https://eur-lex.europa.eu" }], involves: ["ESRS"] };
  const rows = decidedRegulations(signals, [{ slug, name: "CSRD", kind: "regulation", state: "tracked" }], (key) => (key === slug ? research : undefined));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.mentions, 2);
  assert.deepEqual(rows[0]!.companies.sort(), ["Acme", "Beta"]);
  assert.deepEqual(rows[0]!.research, research);
});

test("a decided name nobody mentions any more is still listed, with its state", () => {
  const rows = decidedRegulations([], [{ slug: "dora", name: "DORA", kind: "regulation", state: "ignored" }], () => undefined);
  assert.deepEqual(rows.map((row) => [row.name, row.state, row.mentions]), [["DORA", "ignored", 0]]);
});

test("returning a name to review makes it a candidate again", () => {
  assert.equal(regulationCandidates(signals, new Set()).some((item) => item.slug === regulationSlug("CSRD")), true);
});
