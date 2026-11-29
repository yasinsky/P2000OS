import assert from "node:assert/strict";
import test from "node:test";
import { EXPLORATION_TABS, explorationHref, groupByCompany, parseMinConfidence, parseSignalFilters } from "../lib/exploration-view";

test("exploration links carry only the filters that are set", () => {
  assert.equal(explorationHref({ tab: "evidence" }), "/exploration?tab=evidence");
  assert.equal(
    explorationHref({ tab: "evidence", q: "pricing page", category: "pricing", showArchived: true, scope: "a,b" }),
    "/exploration?tab=evidence&q=pricing+page&category=pricing&showArchived=1&scope=a%2Cb",
  );
  assert.equal(explorationHref({ tab: "evidence", status: "needs_review", minConfidence: "0.7", note: true }), "/exploration?tab=evidence&status=needs_review&minConfidence=0.7&note=1");
});

test("evidence groups by company, sorted by name, keeping row order", () => {
  const rows = [
    { id: 1, companyId: "z", companyName: "Zeta" },
    { id: 2, companyId: "a", companyName: "Acme" },
    { id: 3, companyId: "z", companyName: "Zeta" },
  ];
  const groups = groupByCompany(rows);
  assert.deepEqual(groups.map((group) => group.companyName), ["Acme", "Zeta"]);
  assert.deepEqual(groups[1].rows.map((row) => row.id), [1, 3]);
});

test("minimum confidence is clamped and unusable values mean no filter", () => {
  assert.equal(parseMinConfidence(undefined), undefined);
  assert.equal(parseMinConfidence(""), undefined);
  assert.equal(parseMinConfidence("abc"), undefined);
  assert.equal(parseMinConfidence("0.7"), 0.7);
  assert.equal(parseMinConfidence("5"), 1);
  assert.equal(parseMinConfidence("-1"), 0);
});

test("the Signals tab is an exploration tab with its own filters in the link", () => {
  assert.deepEqual([...EXPLORATION_TABS], ["statements", "evidence", "signals"]);
  assert.equal(
    explorationHref({ tab: "signals", company: "acme", claimType: "2", stage: "supplier_selection", relation: "role:CFO" }),
    "/exploration?tab=signals&company=acme&claimType=2&stage=supplier_selection&relation=role%3ACFO",
  );
  assert.deepEqual(parseSignalFilters({ claimType: "9", relation: "role:CFO", company: "acme" }), {
    companyId: "acme", claimType: undefined, stage: undefined, relationType: "role", relationValue: "CFO",
  });
  assert.deepEqual(parseSignalFilters({}), { companyId: undefined, claimType: undefined, stage: undefined, relationType: undefined, relationValue: undefined });
});

import { exactRelationOption, signalFilterChips, signalsEmptyKind } from "../lib/exploration-view";

test("an exact relation value keeps its own select option and chip", () => {
  assert.deepEqual(exactRelationOption("role:CFO", () => "Role"), { value: "role:CFO", label: "Role: CFO" });
  assert.equal(exactRelationOption("role", () => "Role"), null);
  assert.equal(exactRelationOption(undefined, () => "Role"), null);
  const chips = signalFilterChips({ relation: "role:CFO", relationLabel: "Role: CFO", geoLabel: "Germany", claimType: 2 });
  assert.deepEqual(chips.map((chip) => chip.key), ["claimType", "relation", "geo"]);
});

test("an empty Signals list distinguishes nothing yet from nothing matching", () => {
  assert.equal(signalsEmptyKind(false), "none_yet");
  assert.equal(signalsEmptyKind(true), "no_match");
  assert.deepEqual(signalFilterChips({}), []);
});

import { parseLinkedEntity, parseSignalFilters, signalFilterChips, explorationHref } from "../lib/exploration-view";

test("a linked entity filter parses, round-trips through the URL and shows as a removable chip", () => {
  assert.deepEqual(parseLinkedEntity("partner:abc:1"), { entityKind: "partner", entityId: "abc:1" });
  assert.deepEqual(parseLinkedEntity("partner"), {});
  assert.deepEqual(parseLinkedEntity(undefined), {});
  assert.equal(parseSignalFilters({ linked: "product:p1" }).entityId, "p1");
  assert.match(explorationHref({ tab: "signals", linked: "product:p1" }), /linked=product%3Ap1/);
  assert.deepEqual(signalFilterChips({ linkedLabel: "Linked product: Core" }), [{ key: "linked", label: "Linked product: Core" }]);
});
