import assert from "node:assert/strict";
import test from "node:test";
import { applyGroupChoice, decisionListsBySet, groupByPage, GROUP_CAP, pageKey } from "../lib/competitive-intelligence/signal-page-groups";
import type { CiSignalCandidate, CiSignalCandidateSet } from "../lib/competitive-intelligence/types";

const candidate = (id: string, confidence: number, url: string, extra: Partial<CiSignalCandidate> = {}): CiSignalCandidate => ({
  id, companyId: "c", status: "proposed", confidence, rationale: "r", createdAt: `2026-11-30T10:00:${String(id.length).padStart(2, "0")}Z`,
  evidenceReferences: [{ evidenceId: "e", excerpt: "x", claim: "y", sourceUrl: url }],
  statement: `Statement ${id}`, claimType: 1, relations: [], matchesSignalId: null, ...extra,
});
const set = (id: string, items: CiSignalCandidate[]): CiSignalCandidateSet => ({ id, companyId: "c", operationId: id, status: "pending_review", createdAt: "2026-11-30T10:00:00Z", items });

test("pages are compared by host and path, so tracking parameters and a trailing slash do not split a group", () => {
  assert.equal(pageKey("https://www.Acme.com/News/?utm_source=x#top"), "acme.com/news");
  assert.equal(pageKey("https://acme.com/news"), "acme.com/news");
});

test("waiting signals of several sets are grouped by page, newest first then strongest, biggest page first", () => {
  const groups = groupByPage([
    set("s1", [candidate("a", 70, "https://acme.com/news"), candidate("b", 95, "https://acme.com/news/"), candidate("c", 80, "https://acme.com/blog")]),
    set("s2", [candidate("d", 85, "https://www.acme.com/news"), candidate("e", 60, "https://acme.com/blog", { status: "accepted" })]),
  ]);
  assert.deepEqual(groups.map((group) => group.key), ["acme.com/news", "acme.com/blog"]);
  assert.deepEqual(groups[0].items.map((entry) => `${entry.setId}:${entry.candidate.id}`), ["s1:b", "s2:d", "s1:a"]);
  assert.equal(groups[1].items.length, 1, "decided candidates are not queued again");
});

test("'accept the top few, reject the rest' decides every candidate; the rest are rejected as insignificant", () => {
  const items = Array.from({ length: 8 }, (_, i) => candidate(`c${i}`, 90 - i, "https://acme.com/news", i === 0 ? { matchesSignalId: "acc" } : {}));
  const [group] = groupByPage([set("s1", items)]);
  const result = applyGroupChoice(group, "top_reject_rest");
  assert.equal(Object.keys(result.decisions).length, 8);
  assert.deepEqual(Object.entries(result.decisions).filter(([, d]) => d === "accept").map(([id]) => id), ["c0", "c1", "c2", "c3", "c4"].slice(0, GROUP_CAP));
  assert.deepEqual(Object.values(result.reasons), ["insignificant", "insignificant", "insignificant"]);
  assert.deepEqual(result.matches, { c0: "update" }, "a candidate that restates a signal you have updates it");
  const all = applyGroupChoice(group, "accept_all");
  assert.ok(Object.values(all.decisions).every((d) => d === "accept"));
  const none = applyGroupChoice(group, "reject_all");
  assert.ok(Object.values(none.reasons).every((reason) => reason === "irrelevant"));
});

test("decisions are split per review set, and a set with an undecided candidate is held back", () => {
  const sets = [
    set("s1", [candidate("a", 90, "https://acme.com/news"), candidate("b", 80, "https://acme.com/news", { matchesSignalId: "acc" })]),
    set("s2", [candidate("c", 70, "https://acme.com/news")]),
  ];
  const lists = decisionListsBySet(sets, {
    decisions: { a: "accept", b: "accept", c: undefined }, edits: {}, reasons: {}, matches: { b: "update" },
  });
  assert.deepEqual(lists.map((list) => list.setId), ["s1"]);
  assert.deepEqual(lists[0].decisions.map((entry) => [entry.itemId, entry.decision, entry.matchDecision ?? null]), [["a", "accept", null], ["b", "accept", "update"]]);
  const unmatched = decisionListsBySet(sets, { decisions: { a: "accept", b: "accept", c: "reject" }, edits: {}, reasons: { c: "irrelevant" }, matches: {} });
  assert.deepEqual(unmatched.map((list) => list.setId), ["s2"], "a candidate that restates a signal needs its match answer");
});

test("within a page the newest dated claims come first and undated ones follow", () => {
  const dated = (id: string, confidence: number, day: string | null) => candidate(id, confidence, "https://acme.com/release-notes", {
    statement: day ? `Acme shipped ${id} on ${day}.` : `Acme is ${id}.`,
    relations: day ? [{ relationType: "time_context", value: day }] : [],
  });
  const [group] = groupByPage([set("s1", [dated("old", 99, "2024-01-05"), dated("undated", 95, null), dated("new", 60, "2026-09-01"), dated("mid", 90, "2025-03-02")])]);
  assert.deepEqual(group.items.map((entry) => entry.candidate.id), ["new", "mid", "old", "undated"]);
});
