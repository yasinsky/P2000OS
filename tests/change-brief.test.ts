import assert from "node:assert/strict";
import test from "node:test";
import { buildChangeBrief, isBriefEmpty, type BriefSignal, type TopicPeerRow } from "../lib/competitive-intelligence/change-brief";

const signal = (over: Partial<BriefSignal> = {}): BriefSignal => ({
  companyId: "acme", claimType: 2, relations: [{ relationType: "taxonomy_term", value: "ESG reporting" }], links: [], ...over,
});
const peer = (over: Partial<TopicPeerRow>): TopicPeerRow => ({ topic: "ESG reporting", companyId: "acme", companyName: "Acme", signals: 1, firstPublishedAt: null, ...over });

test("audience comes from persona and role relations only", () => {
  const brief = buildChangeBrief(signal({ relations: [
    { relationType: "persona", value: "CFO" }, { relationType: "role", value: "CFO" }, { relationType: "segment", value: "Banks" }, { relationType: "geography", value: "Finland" }, { relationType: "role", value: "Controller" },
    { relationType: "buying_stage", value: "awareness" },
  ] }), [], null);
  assert.deepEqual(brief.forWhom, ["CFO", "Controller"]);
});

test("the brief names the products and partners a statement mentions, and nothing otherwise", () => {
  const brief = buildChangeBrief(signal({ links: [{ entityKind: "product", entityName: "Platform" }, { entityKind: "partner", entityName: "ARKK" }] }), [], null);
  assert.equal(brief.names, "product Platform and partner ARKK");
  assert.equal(buildChangeBrief(signal(), [], null).names, null);
});

test("a topic lists the other companies and whether your own company has it", () => {
  const rows = [peer({}), peer({ companyId: "b", companyName: "Beta", signals: 3 }), peer({ companyId: "me", companyName: "Us" })];
  const [item] = buildChangeBrief(signal(), rows, "me").compares;
  assert.deepEqual(item.others.map((other) => other.name), ["Beta"]);
  assert.equal(item.selfHas, true);
  const none = buildChangeBrief(signal(), [peer({}), peer({ companyId: "b", companyName: "Beta" })], "me").compares[0];
  assert.equal(none.selfHas, false);
});

test("the position in time needs publication dates and says who was first", () => {
  const rows = [peer({ firstPublishedAt: "2026-03-10" }), peer({ companyId: "b", companyName: "Beta", firstPublishedAt: "2026-03-01" })];
  assert.equal(buildChangeBrief(signal(), rows, null).compares[0].position, "9 days after Beta");
  assert.equal(buildChangeBrief(signal({ companyId: "b" }), rows, null).compares[0].position, "First of the companies you watch to say this");
  const undated = buildChangeBrief(signal(), [peer({}), peer({ companyId: "b", companyName: "Beta" })], null).compares[0];
  assert.equal(undated.position, null);
});

test("a topic nobody else covers adds nothing, and an empty brief says so", () => {
  const brief = buildChangeBrief(signal(), [peer({})], null);
  assert.deepEqual(brief.compares, []);
  assert.equal(isBriefEmpty(brief), true);
  assert.equal(isBriefEmpty(buildChangeBrief(signal({ links: [{ entityKind: "product", entityName: "P" }] }), [], null)), false);
});

test("your own company's signals are not compared with itself", () => {
  const rows = [peer({ companyId: "me", companyName: "Us" }), peer({ companyId: "b", companyName: "Beta" })];
  const [item] = buildChangeBrief(signal({ companyId: "me" }), rows, "me").compares;
  assert.equal(item.selfHas, null);
  assert.deepEqual(item.others.map((other) => other.name), ["Beta"]);
});
