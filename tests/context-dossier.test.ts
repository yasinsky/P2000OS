import assert from "node:assert/strict";
import test from "node:test";
import { buildMatrix, contextHref, groupTimelineByMonth, heatLevel, monthLabel } from "../lib/context-view";
import { buildDossierMarkdown, parseDossierSections } from "../lib/competitive-intelligence/dossier";
import type { CiInsight } from "../lib/competitive-intelligence/types";

const themes = [["pricing", "Pricing"], ["security", "Security"], ["hiring", "Hiring"]] as const;
const companies = [
  { id: "b", name: "Bolt", isSelf: false, evidenceCategoryCounts: { pricing: 4, security: 1 } },
  { id: "a", name: "Acme", isSelf: true, evidenceCategoryCounts: { pricing: 1 } },
  { id: "c", name: "Cirrus", isSelf: false, evidenceCategoryCounts: { pricing: 7 } },
];

test("matrix always keeps Self first, drops out-of-scope companies and empty themes", () => {
  const matrix = buildMatrix(companies, themes, (id) => id === "b");
  assert.deepEqual(matrix.columns.map((column) => column.name), ["Acme", "Bolt"]);
  assert.deepEqual(matrix.rows.map((row) => [row.slug, row.cells]), [["pricing", [1, 4]], ["security", [0, 1]]]);
});

test("matrix without a Self company just follows the scope", () => {
  const matrix = buildMatrix(companies.map((company) => ({ ...company, isSelf: false })), themes, (id) => id !== "a");
  assert.deepEqual(matrix.columns.map((column) => column.name), ["Bolt", "Cirrus"]);
});

test("heat levels bucket evidence counts", () => {
  assert.deepEqual([0, 1, 2, 3, 5, 6, 40].map(heatLevel), [0, 1, 1, 2, 2, 3, 3]);
});

test("timeline is newest first and grouped by month", () => {
  const item = (id: string, date: string) => ({ id, companyId: "a", companyName: "Acme", title: id, date, categories: [] });
  const groups = groupTimelineByMonth([item("old", "2026-07-02T00:00:00Z"), item("new", "2026-09-30T00:00:00Z"), item("mid", "2026-09-01T00:00:00Z")]);
  assert.deepEqual(groups.map((group) => [group.month, group.items.map((entry) => entry.id)]), [["2026-09", ["new", "mid"]], ["2026-07", ["old"]]]);
  assert.equal(monthLabel("2026-09"), "September 2026");
  assert.equal(monthLabel("garbage"), "garbage");
  assert.equal(contextHref({ scope: "a,b", persona: "p1" }), "/context?scope=a%2Cb&persona=p1");
  assert.equal(contextHref({}), "/context");
});

test("dossier sections default to all and ignore unknown ids", () => {
  assert.equal(parseDossierSections(null).length, 6);
  assert.deepEqual(parseDossierSections("matrix,bogus,insights"), ["insights", "matrix"]);
  assert.equal(parseDossierSections("bogus").length, 6);
});

test("dossier markdown carries only stored data and escapes table cells", () => {
  const insight = {
    id: "i1", companyId: "b", companyName: "Bolt", title: "Bolt cuts prices", summary: "Starter plan is cheaper.",
    implications: ["Pressure on entry tier"], recommendedActions: ["Review packaging"], finalScore: 82, confidence: 71,
    evidence: [{ id: "e1", title: "Pricing page", excerpt: "", claim: "", originalUrl: "https://bolt.example/pricing", publishedAt: null, retrievedAt: "2026-09-01T00:00:00Z" }],
  } as unknown as CiInsight;
  const markdown = buildDossierMarkdown({
    generatedAt: "2026-10-14T10:00:00Z",
    scopeLabel: "All companies",
    sections: ["insights", "actions", "matrix", "timeline", "briefs"],
    insights: [insight],
    matrix: { columns: [{ id: "a", name: "Ac|me", isSelf: true }], rows: [{ slug: "pricing", label: "Pricing", cells: [3] }] },
    timeline: [{ id: "e1", companyId: "b", companyName: "Bolt", title: "Pricing page", date: "2026-09-01T00:00:00Z", categories: [] }],
    briefs: [],
  });
  assert.match(markdown, /^# Market dossier/);
  assert.match(markdown, /Bolt cuts prices/);
  assert.match(markdown, /score 82\/100/);
  assert.match(markdown, /- Pricing page \(https:\/\/bolt\.example\/pricing\)/);
  assert.match(markdown, /- Review packaging — Bolt: Bolt cuts prices/);
  assert.match(markdown, /\| Theme \| Ac\\\|me \(Self\) \|/);
  assert.match(markdown, /\| Pricing \| 3 \|/);
  assert.match(markdown, /### September 2026/);
  assert.match(markdown, /No ready briefs in this scope\./);
  const insightsOnly = buildDossierMarkdown({ generatedAt: "2026-10-14T10:00:00Z", scopeLabel: "x", sections: ["insights"], insights: [], matrix: { columns: [], rows: [] }, timeline: [], briefs: [] });
  assert.doesNotMatch(insightsOnly, /Theme matrix|Timeline|Briefs/);
});
