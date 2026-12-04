import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { deriveStatements } from "../lib/statements";
import { MAX_CHAT_STATEMENTS, chatCoverageText, planChatInput } from "../lib/chat-coverage";
import { answerEvidenceQuestion } from "../lib/competitive-intelligence/evidence-chat";
import { ciErrorResponse, readRequestObject } from "../lib/competitive-intelligence/http";
import { CiValidationError } from "../lib/competitive-intelligence/types";
import { scopedCompanyIds, toScopeCompany } from "../lib/scope";
import { pageHref, pageOffset } from "../lib/result-page";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const same = (actual: unknown, expected: unknown) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

test("paged retrieval filters before cutoffs and reports the same filtered total", async (t) => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql") && !name.startsWith("0019")).sort()) {
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
        if (sql.trim()) await db.prepare(sql).run();
      }
    }
    for (const id of ["target", "newer", "reg", "inactive"]) {
      await db.prepare("INSERT INTO ci_companies (id, name, slug, category, status) VALUES (?, ?, ?, ?, ?)")
        .bind(id, id, id, id === "reg" ? "industry_governance" : "competitor", id === "inactive" ? "archived" : "active").run();
    }
    const rows = [
      ...["target", "newer"].flatMap((company) => Array.from({ length: 130 }, (_, index) => ({
        id: `${company}-${String(index).padStart(3, "0")}`, company,
        date: company === "target" ? "2026-01-01" : "2026-10-20", discovery: false,
      }))),
      ...Array.from({ length: 210 }, (_, index) => ({ id: `discovery-${index}`, company: "target", date: "2026-10-26", discovery: true })),
      ...["reg", "inactive"].map((company) => ({ id: `${company}-0`, company, date: "2026-01-01", discovery: false })),
    ];
    for (let offset = 0; offset < rows.length; offset += 50) {
      await db.batch(rows.slice(offset, offset + 50).map((row) => db.prepare(`
        INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(row.id, row.company, row.id, row.date, row.id,
        `Company ${row.company} offers a dedicated analytics workspace for product marketing teams item ${row.id}.`,
        row.id, row.id, JSON.stringify(row.discovery ? { acquisition: "search_grounded_discovery" } : {}))));
    }
    for (const company of ["target", "newer"]) {
      for (let offset = 0; offset < 130; offset += 50) {
        const ids = Array.from({ length: Math.min(50, 130 - offset) }, (_, index) => `${company}-${String(offset + index).padStart(3, "0")}`);
        await db.batch(ids.map((id) => db.prepare("INSERT INTO ci_analyses (id, company_id, evidence_id, status, instruction_version, schema_version, analysis_version, generated_at) VALUES (?, ?, ?, 'completed', 'v', 'v', 'v', 'now')").bind(id, company, id)));
        await db.batch(ids.map((id) => db.prepare(`
          INSERT INTO ci_insights (id, company_id, analysis_id, title, summary, strategic_importance, relevance, confidence, novelty, recency, evidence_quality, final_score, ranking_policy_version, rationale, generated_at)
          VALUES (?, ?, ?, ?, 'Summary', 1, 1, 1, 1, 1, 1, ?, 'v', 'r', 'now')
        `).bind(id, company, id, id, company === "newer" ? 100 : 10)));
      }
    }
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const repository = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database);

    await t.test("61+ sources and discovery exclusions are scoped before paging", async () => {
      const first = await repository.listStatementSourcesPage({ companyIds: ["target"] });
      assert.equal(first.total, 130);
      assert.equal(first.items.length, 60);
      assert.ok(first.items.every((item) => item.companyId === "target" && !item.id.startsWith("discovery")));
      const second = await repository.listStatementSourcesPage({ companyIds: ["target"], offset: 60 });
      assert.equal(second.total, 130);
      assert.equal(second.items[0].id, "target-060");
      const last = await repository.listStatementSourcesPage({ companyIds: ["target"], offset: 120 });
      assert.equal(last.items.length, 10);
      assert.equal(new Set([...first.items, ...second.items, ...last.items].map((item) => item.id)).size, 130);
      assert.equal((await repository.listStatementSourcesPage({ companyIds: [] })).total, 0);
      assert.equal((await repository.listStatementSources({ evidenceIds: [] })).length, 0);
      const ids = Array.from({ length: 120 }, (_, index) => `target-${String(index).padStart(3, "0")}`);
      assert.equal((await repository.listStatementSources({ companyIds: ["target"], evidenceIds: ids, limit: 120 })).length, 120);
      await db.prepare("INSERT INTO ci_statement_dismissals (statement_id, evidence_id, text, archived_at) VALUES ('target-119#0', 'target-119', 'Text', 'now')").run();
      assert.equal((await repository.listDismissedStatementIds(ids)).size, 1);
      await db.prepare("DELETE FROM ci_statement_dismissals WHERE statement_id = 'target-119#0'").run();
    });

    await t.test("101+ evidence and insights retain older scoped matches, search and page counts", async () => {
      const evidence = await repository.listEvidencePage({ companyIds: ["target"], query: "target-", limit: 100 });
      assert.equal(evidence.total, 130);
      assert.equal(evidence.items.length, 100);
      const older = await repository.listEvidencePage({ companyIds: ["target"], query: "target-", offset: 100, limit: 100 });
      assert.equal(older.items.length, 30);
      assert.equal(older.items[0].id, "target-100");
      const insights = await repository.listInsightsPage({ companyIds: ["target"], limit: 100 });
      assert.equal(insights.total, 130);
      assert.equal(insights.items.length, 100);
      assert.equal((await repository.listInsightsPage({ companyIds: ["target"], offset: 100, limit: 100 })).items.length, 30);
      assert.equal((await repository.listEvidencePage({ companyIds: [] })).total, 0);
      assert.equal((await repository.listInsightsPage({ companyIds: [] })).items.length, 0);
      assert.equal((await repository.listEvidencePage({ companyIds: ["target"], query: "missing" })).total, 0);
    });

    await t.test("Files excludes 210 newer discovery rows before its 200 limit and counts archives separately", async () => {
      const all = await repository.listDatasetFilesPage();
      assert.equal(all.total, 261);
      assert.equal(all.items.length, 200);
      assert.equal(all.items.some((item) => item.id.startsWith("discovery")), false);
      const scoped = await repository.listDatasetFilesPage({ companyIds: ["target"] });
      assert.equal(scoped.total, 130);
      assert.equal(scoped.items.length, 130);
      assert.equal((await repository.listDatasetFilesPage({ offset: 200 })).items.length, 61);
      await repository.archiveEvidence("target-000", "now");
      assert.equal((await repository.listDatasetFilesPage({ companyIds: ["target"] })).total, 129);
      const archived = await repository.listDatasetFilesPage({ companyIds: ["target"], archived: true });
      assert.equal(archived.total, 1);
      assert.equal(archived.items[0].id, "target-000");
      await repository.restoreEvidence("target-000");
      await db.prepare("INSERT INTO ci_processing_runs (id, evidence_id, status, pipeline_version, started_at) VALUES ('failed', 'target-001', 'failed', 'v', 'now')").run();
      const attention = await repository.listDatasetFilesPage({ companyIds: ["target"], attentionOnly: true });
      assert.equal(attention.total, 1);
      assert.equal(attention.items[0].id, "target-001");
    });

    await t.test("regulatory facts stay identifiable and are eligible for common retrieval", async () => {
      const sources = await repository.listStatementSources({ companyIds: ["reg"] });
      assert.equal(sources.length, 1);
      assert.equal(sources[0].companyName, "reg");
      assert.equal((await repository.listEvidencePage({ companyIds: ["reg"] })).items[0].id, "reg-0");
    });

    await t.test("Context scopes before its insight cap and does not load export-only evidence", async () => {
      const contextRepository = new Proxy(repository, {
        get(target, key, receiver) {
          if (key === "listEvidencePage") return () => { throw new Error("Context must not load export-only evidence"); };
          return Reflect.get(target, key, receiver);
        },
      });
      const { loadContextData } = loadServerModule<typeof import("../lib/competitive-intelligence/context-data")>(
        "lib/competitive-intelligence/context-data.ts", { "./repository": { getCiRepository: () => contextRepository } },
      );
      const data = await loadContextData({ scope: "target", insightOffset: 100 });
      assert.equal(data.insightPage.total, 130);
      assert.equal(data.insights.length, 30);
      assert.ok(data.insights.every((item) => item.companyId === "target"));
      assert.equal("timeline" in data, false);
      assert.equal("evidencePage" in data, false);
    });

    await t.test("chat revalidates all 120 selected sources and rejects outside-scope, dismissed and oversize inputs", async () => {
      let calls = 0;
      const endpoint = loadServerModule<typeof import("../app/api/v1/competitive-intelligence/chat/route")>(
        "app/api/v1/competitive-intelligence/chat/route.ts", {
          "@/lib/competitive-intelligence/evidence-chat": {
            MAX_CHAT_STATEMENTS, MAX_QUESTION_CHARS: 500, READING_TASKS: ["question", "summarize", "compare", "statements"],
            answerEvidenceQuestion: async (question: string, statements: Parameters<typeof answerEvidenceQuestion>[1]) => {
              calls++;
              return answerEvidenceQuestion(question, statements, {
                router: { execute: async () => ({ status: "completed", taskId: "fake", output: { answer: "Stored text.", citations: ["target-119#0"] } }) } as never,
              });
            },
          },
          "@/lib/competitive-intelligence/http": { ciErrorResponse, readRequestObject },
          "@/lib/competitive-intelligence/repository": { getCiRepository: () => repository },
          "@/lib/competitive-intelligence/types": { CiValidationError },
          "@/lib/competitive-intelligence/chat-selection": loadServerModule("lib/competitive-intelligence/chat-selection.ts", { "./types": { CiValidationError } }),
          "@/lib/statements": await import("../lib/statements"),
          "@/lib/scope": { scopedCompanyIds, toScopeCompany },
        },
      );
      const ids = Array.from({ length: 120 }, (_, index) => `target-${String(index).padStart(3, "0")}#0`);
      const send = (statementIds: string[], scope = "target", task = "question") => endpoint.POST(new Request("https://test/chat", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "What changed?", statementIds, scope, task }),
      }));
      const response = await send(ids);
      assert.equal(response.status, 200);
      const body = await response.json() as { coverage: { included: number; sources: number }; citations: string[] };
      assert.equal(body.coverage.included, 120);
      assert.equal(body.coverage.sources, 120);
      same(body.citations, ["target-119#0"]);
      assert.equal((await send(ids, "target", "unsupported")).status, 400);
      assert.equal((await send([...ids, "target-120#0"])).status, 400);
      assert.equal((await send(["newer-000#0"])).status, 409);
      assert.equal((await send(["target-000#0"], "none")).status, 409);
      await db.prepare("INSERT INTO ci_statement_dismissals (statement_id, evidence_id, text, archived_at) VALUES ('target-000#0', 'target-000', 'Text', 'now')").run();
      assert.equal((await send(["target-000#0"])).status, 409);
      assert.equal(calls, 1, "invalid selections must not invoke AI");
    });
  } finally {
    await mf.dispose();
  }
});

test("121+ chat statements disclose their omitted company before send and never silently truncate in the service", async () => {
  const statements = deriveStatements(Array.from({ length: 121 }, (_, index) => ({
    id: `e-${index}`, companyId: index === 120 ? "last" : "first", companyName: index === 120 ? "Last company" : "First company",
    title: "Source", content: `This company offers analytics capabilities to enterprise product marketing teams number ${index}.`,
  })));
  const plan = planChatInput(statements);
  assert.equal(plan.statements.length, 120);
  assert.equal(plan.coverage.eligible, 121);
  assert.match(chatCoverageText(plan.coverage), /Will read 120 of 121/);
  assert.match(chatCoverageText(plan.coverage), /Last company \(0\/1\)/);
  await assert.rejects(() => answerEvidenceQuestion("Question", statements, { router: { execute: async () => { throw new Error("must not call"); } } as never }), /at most 120/);
  const focused = planChatInput(statements.filter((item) => item.companyId === "last"));
  assert.equal(focused.statements[0].id, "e-120#0", "narrowing brings the previously excluded relevant statement into the input");
});

test("page links preserve scope and other filters; invalid offsets cannot create unsafe SQL bounds", () => {
  assert.equal(pageOffset("2", 60), 60);
  for (const value of ["bad", "-1", "1.5", "Infinity", "9007199254740991"]) assert.equal(pageOffset(value, 100), 0);
  const href = pageHref("/exploration?tab=evidence&scope=target&q=pricing&showArchived=1", "page", 100, 100);
  assert.match(href, /scope=target/);
  assert.match(href, /q=pricing/);
  assert.match(href, /showArchived=1/);
  assert.match(href, /page=2/);
  assert.doesNotMatch(pageHref(href, "page", 0, 100), /page=/);
});

test("preflight UI exposes 121+ coverage and paged results never advertise complete coverage", () => {
  const statements = deriveStatements(Array.from({ length: 121 }, (_, index) => ({
    id: `source-${index}`, companyId: index === 120 ? "last" : "first", companyName: index === 120 ? "Last company" : "First company",
    title: "Title", content: `This statement provides a useful fact for marketing teams reading item ${index}.`,
  })));
  const link = { WorkingContextLink: ({ currentHref, ...props }: ComponentProps<"a"> & { currentHref?: string }) => createElement("a", { ...props, "data-origin": currentHref }) };
  const { StatementsWorkbench } = loadServerModule<typeof import("../components/rail/statements-workbench")>(
    "components/rail/statements-workbench.tsx", {
      "./archive-controls": { DismissButton: () => null },
      "./working-context-link": link,
    },
  );
  const html = renderToStaticMarkup(createElement(StatementsWorkbench, {
    sources: statements.map((item) => ({ id: item.evidenceId, title: item.sourceTitle, companyId: item.companyId, companyName: item.companyName })),
    statements, companies: [], lens: null,
    initialFilters: { q: "", theme: "All", sentiment: "All", sources: null }, returnHref: "/exploration",
  }));
  assert.match(html, /Will read 120 of 121/);
  assert.match(html, /Last company \(0\/1\)/);
  assert.match(html, /Only the first 120 will be read/);
  const { ResultPagination } = loadServerModule<typeof import("../components/rail/result-pagination")>(
    "components/rail/result-pagination.tsx", { "./working-context-link": link },
  );
  const pages = renderToStaticMarkup(createElement(ResultPagination, {
    page: { items: Array(60).fill({}), total: 130, offset: 60, limit: 60 }, href: "/exploration?scope=target&page=2", label: "Sources",
  }));
  assert.match(pages, /61–120 of 130/);
  assert.match(pages, /partial results/);
  assert.match(pages, /Next 10 sources/, "says how many it moves to");
  assert.match(pages, /Previous 60 sources/);
});
