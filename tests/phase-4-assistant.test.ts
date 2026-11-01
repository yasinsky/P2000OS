import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { buildQuestions, questionCompanyId } from "../lib/competitive-intelligence/assistant-questions";
import { composeDossier, type DossierInputs } from "../lib/competitive-intelligence/dossier-composition";
import { frameworkMarkdown } from "../lib/competitive-intelligence/framework-format";
import { frameworkMaterial, runFramework, type FrameworkMaterial } from "../lib/competitive-intelligence/frameworks";
import { quarterOf, runGapCheck, type GapEvidenceRow } from "../lib/competitive-intelligence/gap-check";
import { buildNarrative } from "../lib/competitive-intelligence/narrative";
import type { AiReasoningRouter } from "../lib/ai-routing/router";

const now = new Date("2026-11-01T00:00:00Z");
const companies = [
  { id: "self", name: "Vicosight", isSelf: true, websiteUrl: "https://vicosight.com" },
  { id: "rival", name: "Workiva", isSelf: false, websiteUrl: "https://workiva.com" },
  { id: "bare", name: "Bare", isSelf: false, websiteUrl: null },
];
const row = (companyId: string, sourceClass: GapEvidenceRow["sourceClass"], categories: string[], publishedAt: string | null): GapEvidenceRow => ({ companyId, sourceClass, categories, publishedAt });

test("the gap check compares competitors against your own company", () => {
  const check = runGapCheck({
    companies, now,
    coverage: [{ companyId: "rival", companyName: "Workiva", isSelf: false, scanned: true, cells: [{ sourceClass: "newsroom", state: "blocked", decision: null, decided: false, urls: [], sourceIds: [], primaryUrl: null }] }],
    rows: [
      row("self", "release_notes", ["Product"], "2026-08-01T00:00:00Z"),
      row("self", "newsroom", ["Pricing"], "2026-02-01T00:00:00Z"),
      row("self", "blog", [], "2020-01-01T00:00:00Z"),
      row("rival", "blog", ["Product"], "2026-08-20T00:00:00Z"),
    ],
  });
  assert.equal(check.ownName, "Vicosight");
  const rival = check.companies.find((company) => company.companyId === "rival")!;
  const labels = rival.gaps.map((gap) => [gap.kind, gap.label, gap.researchable]);
  assert.deepEqual(labels, [
    ["source_class", "Release notes", true],
    ["source_class", "Newsroom & press", false],
    ["content_type", "Pricing", true],
    ["period", "Dated items: 2026 Q1", true],
  ]);
  assert.ok(rival.gaps.every((gap) => gap.question.length <= 300));
  assert.ok(check.companies.find((company) => company.companyId === "bare")!.gaps.every((gap) => !gap.researchable));
  assert.equal(runGapCheck({ companies: companies.slice(1), coverage: [], rows: [], now }).ownName, null);
  assert.equal(quarterOf("2026-10-01"), "2026 Q4");
});

test("questions ask about the least certain item first and skip what's answered", () => {
  const gaps = [{ key: "rival|gap|source_class:newsroom", companyId: "rival", companyName: "Workiva", kind: "source_class" as const, label: "Newsroom", detail: "d", question: "Where?", researchable: false },
    { key: "rival|gap|period:x", companyId: "rival", companyName: "Workiva", kind: "period" as const, label: "P", detail: "d", question: "Search", researchable: true }];
  const unsure = [
    { kind: "signal" as const, id: "s1", companyId: "rival", companyName: "Workiva", text: "High", confidence: 60 },
    { kind: "event" as const, id: "e1", companyId: "rival", companyName: "Workiva", text: "Low", confidence: 20 },
    { kind: "signal" as const, id: "s2", companyId: "rival", companyName: "Workiva", text: "Sure", confidence: 90 },
  ];
  const questions = buildQuestions({ unsure, gaps, answered: new Set(["rival|signal|s1"]) });
  assert.deepEqual(questions.map((question) => question.key), ["rival|event|e1", "rival|gap|source_class:newsroom"]);
  assert.equal(questionCompanyId("rival|event|e1"), "rival");
  assert.equal(questionCompanyId("nonsense"), null);
});

test("the narrative counts themes, regions, regulations and quarters", () => {
  const [company] = buildNarrative({
    signals: [
      { companyId: "rival", companyName: "Workiva", statement: "Supports ESEF and CSRD", unreviewed: true, relations: [{ relationType: "taxonomy_term", value: "product" }, { relationType: "geography", value: "EU" }] },
      { companyId: "rival", companyName: "Workiva", statement: "CSRD tagging", unreviewed: false, relations: [{ relationType: "taxonomy_term", value: "product" }] },
    ],
    events: [{ companyId: "rival", eventDate: "2026-02-01" }, { companyId: "rival", eventDate: "2026-03-01" }, { companyId: "rival", eventDate: "2026-07-01" }],
  });
  assert.equal(company.unreviewedCount, 1);
  assert.deepEqual(company.themes, [{ value: "product", count: 2 }]);
  assert.deepEqual(company.regions, [{ value: "EU", count: 1 }]);
  assert.deepEqual(company.regulations[0], { value: "CSRD", count: 2 });
  assert.deepEqual(company.eventsByQuarter, [{ quarter: "2026 Q1", count: 2 }, { quarter: "2026 Q3", count: 1 }]);
});

const material = (companyId: string, companyName: string): FrameworkMaterial => ({
  companyId, companyName,
  items: [1, 2, 3].map((index) => ({ id: `signal:${companyId}${index}`, text: `Fact ${index} about ${companyName}` })),
  unreviewed: [`signal:${companyId}1`],
  sources: { [`signal:${companyId}1`]: { label: "One", href: "/e/1" } },
  gaps: [],
});

function routerReturning(output: unknown, calls: unknown[] = []) {
  return { execute: async (request: unknown) => { calls.push(request); return { status: "completed", output, taskId: "t" }; } } as unknown as AiReasoningRouter;
}

test("SWOT keeps only cited lines, labels unreviewed ones and marks empty lists as gaps", async () => {
  const result = await runFramework({
    template: "swot", materials: [material("self", "Vicosight"), { ...material("thin", "Thin"), items: [] }], id: () => "t",
    router: routerReturning({
      strengths: [{ text: "Fact one holds", citations: ["signal:self1"] }, { text: "Invented", citations: ["signal:nope"] }],
      weaknesses: [{ text: "Has 99 customers", citations: ["signal:self2"] }],
      opportunities: [], threats: [],
    }),
  });
  assert.equal(result.status, "completed");
  assert.deepEqual(result.swot!.strengths.map((line) => [line.text, line.unreviewed]), [["Fact one holds", true]]);
  assert.equal(result.swot!.weaknesses.length, 0);
  assert.ok(result.gaps.some((gap) => gap.startsWith("Thin: left out")));
  assert.ok(result.gaps.includes("Threats: no supported line in the filed material."));
  const markdown = frameworkMarkdown(result);
  assert.match(markdown, /Fact one holds \(AI, unreviewed\)/);
  assert.match(markdown, /## Gaps/);
});

test("a quadrant places a company only on its own material and spends nothing when too thin", async () => {
  const result = await runFramework({
    template: "quadrant", axes: { x: "Depth", y: "Reach" }, materials: [material("a", "A"), material("b", "B"), material("c", "C")],
    router: routerReturning({ placements: [
      { companyId: "a", x: 150, y: 20, text: "Strong", citations: ["signal:a2"] },
      { companyId: "b", x: 10, y: 20, text: "Borrowed", citations: ["signal:a1"] },
    ] }),
  });
  assert.deepEqual(result.placements.map((item) => [item.companyId, item.x]), [["a", 100]]);
  assert.ok(result.gaps.some((gap) => gap.startsWith("B: not placed")));
  const calls: unknown[] = [];
  const thin = await runFramework({ template: "quadrant", axes: { x: "D", y: "R" }, materials: [material("a", "A")], router: routerReturning({}, calls) });
  assert.equal(thin.status, "unresolved");
  assert.equal(calls.length, 0);
  await assert.rejects(runFramework({ template: "quadrant", axes: { x: "", y: "R" }, materials: [material("a", "A")] }), /Name both axes/);
});

test("framework material comes from ready dossier sections and carries the unreviewed marker", () => {
  const inputs: DossierInputs = {
    company: { id: "c", name: "Co", category: "competitor", status: "active", websiteUrl: null, organisationType: null, notes: null, legalEntities: [], productUrls: [], socialUrls: [], isSelf: false },
    knowledge: [], evidence: [], insights: [], register: [],
    events: { available: true, reason: null, rows: [] },
    signals: { available: true, reason: null, rows: [1, 2, 3].map((index) => ({ id: `s${index}`, statement: `Claim ${index}`, claimType: 2 as const, confidence: 80, unreviewed: index === 1, evidence: [{ evidenceId: "e", excerpt: "x" }] })) },
  };
  const result = frameworkMaterial(inputs, now);
  assert.deepEqual(result.items.map((item) => item.id), ["signal:s1", "signal:s2", "signal:s3"]);
  assert.deepEqual(result.unreviewed, ["signal:s1"]);
  assert.equal(result.sources["signal:s1"].href, "/competitive-intelligence/evidence/e");
  assert.ok(result.gaps.some((gap) => gap.startsWith("Co: Product")));
  assert.ok(composeDossier(inputs, now).sections.length);
});

test("answers reach extraction, aren't asked again, and the assistant queries run on the real schema", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
        if (sql.trim()) await db.prepare(sql).run();
      }
    }
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const ci = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database);
    const at = now.toISOString();
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(at, at).run();
    await ci.addAnnotation({ id: "a1", entityType: "assistant_question", entityId: "acme|signal|s1", body: "Asked: Is this right? Answer from the user: No.", createdAt: at });
    await ci.addAnnotation({ id: "a2", entityType: "assistant_question", entityId: "other|signal|s2", body: "Someone else", createdAt: at });
    assert.deepEqual((await ci.signals.listSignalCorrections("acme")).notes, ["Asked: Is this right? Answer from the user: No."]);
    assert.ok((await ci.listAnsweredQuestionKeys()).has("acme|signal|s1"));
    assert.deepEqual(await ci.listGapEvidence("2025-01-01"), []);
    assert.deepEqual(await ci.listUnsureItems(), []);
  } finally {
    await mf.dispose();
  }
});
