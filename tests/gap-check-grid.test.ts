import assert from "node:assert/strict";
import test from "node:test";
import { gapCellKey, gapSourceClass, runGapCheck, splitGapsForGrid } from "../lib/competitive-intelligence/gap-check";

const NOW = new Date("2026-12-02T00:00:00Z");
const companies = [
  { id: "me", name: "Acme", isSelf: true, websiteUrl: "https://acme.example/" },
  { id: "rival", name: "Rival", isSelf: false, websiteUrl: "https://rival.example/" },
];
const rows = [
  { companyId: "me", sourceClass: "blog" as const, categories: ["Pricing"], publishedAt: "2026-10-05T00:00:00Z" },
  { companyId: "me", sourceClass: "newsroom" as const, categories: [], publishedAt: "2026-07-05T00:00:00Z" },
  { companyId: "me", sourceClass: "event_website" as const, categories: [], publishedAt: null },
];

test("source-class gaps on a grid column move onto that cell; topics, periods and classes without a column stay in the list", () => {
  const check = runGapCheck({ companies, coverage: [], rows, now: NOW });
  const before = check.companies[0]!.gaps;
  assert.ok(before.some((gap) => gap.kind === "source_class"));
  assert.ok(before.some((gap) => gap.kind === "content_type"));
  assert.ok(before.some((gap) => gap.kind === "period"));

  const { inGrid, rest } = splitGapsForGrid(check, ["blog", "newsroom"]);
  assert.deepEqual([...inGrid.keys()].sort(), [gapCellKey("rival", "blog"), gapCellKey("rival", "newsroom")]);
  assert.equal(inGrid.get(gapCellKey("rival", "blog"))?.detail, "Acme has 1 item, Rival has none.");
  const left = rest.companies[0]!.gaps;
  assert.equal(left.filter((gap) => gap.kind === "source_class").length, 1, "event_website has no grid column, so it stays listed");
  assert.equal(gapSourceClass(left.find((gap) => gap.kind === "source_class")!), "event_website");
  assert.ok(left.some((gap) => gap.kind === "content_type") && left.some((gap) => gap.kind === "period"));
  assert.equal(left.length + inGrid.size, before.length, "nothing is lost or counted twice");
});

test("a gap is shown once: on the grid or in the list, never both", () => {
  const check = runGapCheck({ companies, coverage: [], rows, now: NOW });
  const { inGrid, rest } = splitGapsForGrid(check, ["blog", "newsroom", "event_website"]);
  const listed = new Set(rest.companies.flatMap((company) => company.gaps.map((gap) => gap.key)));
  for (const gap of inGrid.values()) assert.equal(listed.has(gap.key), false, gap.key);
  assert.equal(rest.companies[0]!.gaps.some((gap) => gap.kind === "source_class"), false);
});

test("without your own company there is nothing to split", () => {
  const check = runGapCheck({ companies: [{ ...companies[1]!, isSelf: false }], coverage: [], rows: [], now: NOW });
  const { inGrid, rest } = splitGapsForGrid(check, ["blog"]);
  assert.equal(inGrid.size, 0);
  assert.equal(rest.ownName, null);
});

import { ASSISTANT_VIEWS, retiredViewRedirect } from "../lib/exploration-view";

test("the gap check is no longer an Ask view, and its old link goes to Coverage with the scope kept", () => {
  assert.equal((ASSISTANT_VIEWS as readonly string[]).includes("gaps"), false);
  assert.deepEqual([...ASSISTANT_VIEWS], ["chat", "regulators", "questions", "frameworks"]);
  assert.equal(retiredViewRedirect({ view: "gaps" }), "/dataset?tab=sources&view=coverage");
  assert.equal(retiredViewRedirect({ view: "gaps", scope: "b,c" }), "/dataset?tab=sources&view=coverage&scope=b%2Cc");
  assert.equal(retiredViewRedirect({ view: "questions" }), null);
  assert.equal(retiredViewRedirect({}), null);
});
