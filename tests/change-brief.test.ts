import assert from "node:assert/strict";
import test from "node:test";
import { buildChangeBrief, describeSignalDate, isBriefEmpty, type BriefSignal, type TopicPeerRow } from "../lib/competitive-intelligence/change-brief";
import { canOrder, signalDate } from "../lib/competitive-intelligence/signal-date";

const NOW = new Date("2026-11-20T00:00:00Z");
const signal = (over: Partial<BriefSignal> = {}): BriefSignal => ({
  id: "s-acme", companyId: "acme", claimType: 2, relations: [{ relationType: "taxonomy_term", value: "ESG" }], links: [], ...over,
});
const peer = (over: Partial<TopicPeerRow>): TopicPeerRow => ({
  topic: "ESG", signalId: "s-acme", companyId: "acme", companyName: "Acme", publishedAt: null, firstSeenAt: null, timePhrases: [], ...over,
});
const brief = (s: BriefSignal, rows: TopicPeerRow[], selfId: string | null = null) => buildChangeBrief(s, rows, selfId, NOW);

test("audience comes from persona and role relations only", () => {
  const result = brief(signal({ relations: [
    { relationType: "persona", value: "CFO" }, { relationType: "role", value: "CFO" }, { relationType: "segment", value: "Banks" },
    { relationType: "geography", value: "Finland" }, { relationType: "role", value: "Controller" }, { relationType: "buying_stage", value: "awareness" },
  ] }), []);
  assert.deepEqual(result.forWhom, ["CFO", "Controller"]);
});

test("the brief names the products and partners a statement mentions, and nothing otherwise", () => {
  const result = brief(signal({ links: [{ entityKind: "product", entityName: "Platform" }, { entityKind: "partner", entityName: "ARKK" }] }), []);
  assert.equal(result.names, "product Platform and partner ARKK");
  assert.equal(brief(signal(), []).names, null);
});

test("a statement's own date beats the publication date, and a first capture never orders", () => {
  const stated = signalDate({ timePhrases: ["3 November, 2026"], publishedAt: "2026-11-10", firstSeenAt: "2026-11-12", now: NOW });
  assert.deepEqual(stated, { date: "2026-11-03", kind: "stated" });
  assert.deepEqual(signalDate({ timePhrases: ["Q2 2026"], publishedAt: "2026-07-01T09:00:00Z", firstSeenAt: null, now: NOW }), { date: "2026-07-01", kind: "published" });
  const seen = signalDate({ timePhrases: [], publishedAt: null, firstSeenAt: "2026-11-12T05:00:00Z", now: NOW });
  assert.deepEqual(seen, { date: "2026-11-12", kind: "seen_by" });
  assert.equal(canOrder(seen), false);
  assert.equal(canOrder(stated), true);
  assert.equal(signalDate({ timePhrases: [], publishedAt: null, firstSeenAt: null, now: NOW }), null);
  assert.equal(describeSignalDate(stated!), "2026-11-03 (stated in the text)");
});

test("a date after today is a plan, not a move; a year or quarter cannot date a move", () => {
  assert.deepEqual(signalDate({ timePhrases: ["15 December 2026"], publishedAt: "2026-09-01", firstSeenAt: null, now: NOW }), { date: "2026-09-01", kind: "published" });
  assert.equal(signalDate({ timePhrases: ["2026", "Q2 2026", "FY2023"], publishedAt: null, firstSeenAt: null, now: NOW }), null);
});

test("a move is compared only with moves inside the window, and says who was first", () => {
  const rows = [
    peer({ publishedAt: "2026-03-10" }),
    peer({ signalId: "s-b", companyId: "b", companyName: "Beta", publishedAt: "2026-03-01" }),
    peer({ signalId: "s-c", companyId: "c", companyName: "Gamma", publishedAt: "2025-01-01" }),
    peer({ signalId: "s-d", companyId: "d", companyName: "Delta" }),
  ];
  const result = brief(signal(), rows);
  assert.equal(result.move, true);
  assert.deepEqual(result.compares[0].others.map((other) => other.name), ["Beta"]);
  assert.equal(result.compares[0].position, "9 days after Beta");
  const first = brief(signal({ id: "s-b", companyId: "b" }), rows);
  assert.equal(first.compares[0].position, "First of the companies you watch to say this");
});

test("a standing fact lists every company on the topic and gives no position", () => {
  const rows = [peer({}), peer({ signalId: "s-b", companyId: "b", companyName: "Beta", publishedAt: "2026-03-01" }), peer({ signalId: "s-c", companyId: "c", companyName: "Gamma" })];
  const result = brief(signal(), rows, "me");
  assert.equal(result.move, false);
  assert.deepEqual(result.compares[0].others.map((other) => other.name), ["Beta", "Gamma"]);
  assert.equal(result.compares[0].position, null);
  assert.equal(result.compares[0].selfHas, false);
  assert.equal(brief(signal(), [...rows, peer({ signalId: "s-me", companyId: "me", companyName: "Us" })], "me").compares[0].selfHas, true);
});

test("a topic nobody else covers adds nothing, and an empty brief says so", () => {
  const result = brief(signal(), [peer({})]);
  assert.deepEqual(result.compares, []);
  assert.equal(isBriefEmpty(result), true);
  assert.equal(isBriefEmpty(brief(signal({ links: [{ entityKind: "product", entityName: "P" }] }), [])), false);
});

test("your own company's signals are not compared with itself", () => {
  const rows = [peer({ signalId: "s-me", companyId: "me", companyName: "Us" }), peer({ signalId: "s-b", companyId: "b", companyName: "Beta" })];
  const [item] = brief(signal({ id: "s-me", companyId: "me" }), rows, "me").compares;
  assert.equal(item.selfHas, null);
  assert.deepEqual(item.others.map((other) => other.name), ["Beta"]);
});

test("a signal tied to a regulation is compared on that regulation, not on the broad compliance topic", () => {
  const s = signal({ relations: [{ relationType: "taxonomy_term", value: "compliance" }], links: [{ entityKind: "regulation", entityName: "CSRD" }] });
  const rows = [
    peer({ topic: "compliance", signalId: "s-x", companyId: "x", companyName: "Everyone" }),
    peer({ topic: "CSRD", signalId: "s-b", companyId: "b", companyName: "Beta" }),
    peer({ topic: "CSRD" }),
  ];
  const result = brief(s, rows);
  assert.equal(result.names, "regulation CSRD");
  assert.deepEqual(result.compares.map((item) => item.topic), ["CSRD"]);
  assert.deepEqual(result.compares[0].others.map((other) => other.name), ["Beta"]);
});

test("a signal that names a format says so in the brief", () => {
  const result = buildChangeBrief(signal({ links: [{ entityKind: "format", entityName: "iXBRL" }, { entityKind: "regulation", entityName: "ESEF" }] }), [], null);
  assert.equal(result.names, "regulation ESEF and format iXBRL");
});
