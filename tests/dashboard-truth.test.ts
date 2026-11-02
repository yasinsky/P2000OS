import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test from "node:test";
import { Children, cloneElement, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadServerModule } from "./helpers/server-module";
import { workflowActionLabel } from "../lib/cost-lab-workflow-label";
import * as dashboardFormat from "../lib/dashboard-format";
import { resolveCostPeriodSelection } from "../lib/cost-periods";
import { BarList } from "../components/rail/charts";
import { aggregateFeedback, renderFeedbackReportMarkdown } from "../lib/competitive-intelligence/feedback-aggregation";

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  const db: D1Database = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      let bindings: SQLInputValue[] = [];
      return {
        bind(...values: unknown[]) {
          bindings = values.map((value) => {
            if (value === null || typeof value === "string" || typeof value === "number") return value;
            throw new Error("Unsupported fixture binding");
          });
          return this;
        },
        async all<T>() { return { success: true, results: statement.all(...bindings) as T[], meta: {} }; },
        async first<T>() { return (statement.get(...bindings) ?? null) as T | null; },
        async run<T>() { const result = statement.run(...bindings); return { success: true, results: [] as T[], meta: { changes: Number(result.changes) } }; },
      };
    },
    batch: async () => { throw new Error("No writes expected"); },
    exec: async () => { throw new Error("No writes expected"); },
    dump: async () => { throw new Error("No dumps expected"); },
  };
  sqlite.exec(`
    CREATE TABLE ci_companies(id TEXT PRIMARY KEY, name TEXT, status TEXT);
    CREATE TABLE ci_company_profile_scan_runs(id TEXT PRIMARY KEY, company_id TEXT, started_at TEXT);
    CREATE TABLE ci_evidence(id TEXT PRIMARY KEY, company_id TEXT, retrieved_at TEXT);
    CREATE TABLE ci_profile_proposal_runs(id TEXT PRIMARY KEY, company_id TEXT, created_at TEXT);
    CREATE TABLE ci_dossiers(id TEXT PRIMARY KEY, company_id TEXT, composed_at TEXT);
    CREATE TABLE ci_sources(id TEXT PRIMARY KEY);
    CREATE TABLE ci_analyses(id TEXT PRIMARY KEY);
    CREATE TABLE ci_briefs(id TEXT PRIMARY KEY);
    CREATE TABLE usage_events(id TEXT PRIMARY KEY, workflow TEXT, task TEXT, trace_id TEXT, external_event_id TEXT,
      timestamp TEXT, status TEXT, estimated_cost_usd_micros INTEGER, confirmed_cost_usd_micros INTEGER, calculation_status TEXT);
  `);
  const operationMigration = readFileSync("drizzle/0006_competitive_intelligence_reliability.sql", "utf8");
  const table = operationMigration.match(/CREATE TABLE IF NOT EXISTS `ci_operations`[\s\S]+?\n\);/);
  assert.ok(table);
  sqlite.exec(table[0]);
  return { sqlite, db };
}

test("run actions never render known UUID workflow IDs as user-facing names", () => {
  const id = "e37da357-a7fe-4734-9f60-f8f2d709d0f7";
  for (const [prefix, label] of [
    ["ci-dossier-", "Company dossier composition"], ["ci-signals-", "Signal extraction"],
    ["ci-event-extraction-", "Timeline event extraction"], ["ci-trend-synthesis-", "Trend synthesis"],
    ["ci-positioning-", "Positioning assessment"], ["ci-company-profile-", "Company profile analysis"],
    ["ci-evidence-profile-proposal-", "Profile update proposal"], ["ci-evidence-", "Evidence analysis"],
  ]) assert.equal(workflowActionLabel(prefix + id), label);
  assert.equal(workflowActionLabel("future-workflow-" + id), "Future Workflow");
  assert.equal(workflowActionLabel("ci-file-titles"), "File title assistance");
  assert.equal(workflowActionLabel("ci-evidence-chat"), "Cited evidence reading");
  assert.equal(workflowActionLabel("ci-evidence-gap-search"), "Public evidence gap search");
  assert.equal(workflowActionLabel("constructor"), "Constructor");
});

test("real workflow joins identify company/action/time without multiplying cost or including out-of-period events", async () => {
  const f = fixture();
  try {
    f.sqlite.exec(`
      INSERT INTO ci_companies VALUES ('a','Acme','active'),('b','Beta','archived');
      INSERT INTO ci_dossiers VALUES ('dossier-one','a','2026-10-25T10:00:00Z'),('dossier-two','a','2026-10-25T11:00:00Z');
      INSERT INTO ci_operations(id,operation_type,company_id,state,stage,message,initiator,created_at,started_at)
      VALUES ('signal-one','signal_extraction','b','succeeded','done','Done','user','2026-10-25T09:00:00Z','2026-10-25T09:00:03Z');
      INSERT INTO usage_events VALUES
        ('u1','ci-dossier-dossier-one','compose','t1','e1','2026-10-25T10:00:01Z','success',1000000,null,'estimated'),
        ('u2','ci-dossier-dossier-one','compose','t1','e2','2026-10-25T10:00:02Z','success',2000000,null,'estimated'),
        ('u3','ci-dossier-dossier-two','compose','t2','e3','2026-10-25T11:00:01Z','success',4000000,null,'estimated'),
        ('u4','ci-signals-signal-one','extract','t3','e4','2026-10-25T09:00:04Z','success',5000000,null,'estimated'),
        ('old','ci-dossier-dossier-one','compose','t0','old','2026-08-01T10:00:00Z','success',999000000,null,'estimated'),
        ('orphan','ci-event-extraction-missing','extract','t4','e5','2026-10-25T08:00:00Z','success',1000000,null,'estimated');
    `);
    const data = loadServerModule<typeof import("../lib/cost-lab-data")>("lib/cost-lab-data.ts", {
      "cloudflare:workers": { env: { DB: f.db } }, "../db": {},
      "./monitoring": { measureDbQuery: (_name: string, run: () => unknown) => run() },
    });
    const result = await data.getCostLabCostOverview({
      start: new Date("2026-10-25T00:00:00Z"), endExclusive: new Date("2026-10-26T00:00:00Z"),
      startInput: "2026-10-25", endInput: "2026-10-25", label: "Fixture day",
    });
    assert.equal(result.summary.estimated, 13);
    assert.equal(result.workflowSpend.length, 4);
    const first = result.workflowSpend.find((row) => row.id === "ci-dossier-dossier-one")!;
    const second = result.workflowSpend.find((row) => row.id === "ci-dossier-dossier-two")!;
    assert.equal(first.label, "Acme · Company dossier composition");
    assert.equal(first.value, 3);
    assert.equal(second.value, 4);
    assert.notEqual(first.detail, second.detail);
    assert.match(first.detail!, /2026.*10:00:00 UTC.*2 usage events/);
    assert.equal(result.costPerSuccessfulOperation.find((row) => row.id === first.id)?.value, 1.5, "denominator remains successful events, not trace/operation count");
    assert.equal(result.workflowSpend.find((row) => row.id === "ci-signals-signal-one")?.label, "Beta · Signal extraction");
    assert.match(result.workflowSpend.find((row) => row.id === "ci-event-extraction-missing")!.detail!, /First usage in period.*08:00:00 UTC/);
    const html = renderToStaticMarkup(createElement(BarList, { rows: result.workflowSpend, format: dashboardFormat.formatUsd }));
    assert.match(html, /Technical details/);
    assert.match(html, /Workflow ID: ci-dossier-dossier-one/);
    assert.doesNotMatch(html, />Ci Dossier/);
  } finally { f.sqlite.close(); }
});

test("history is filtered before its limit, newest-first, without starving behind current work", async () => {
  const f = fixture();
  try {
    f.sqlite.exec("INSERT INTO ci_companies VALUES ('a','Acme','active'),('b','Beta','archived')");
    const insert = f.sqlite.prepare("INSERT INTO ci_operations(id,operation_type,company_id,state,stage,message,initiator,created_at) VALUES (?,?,?,?, 'fixture','Fixture','user',?)");
    for (let index = 0; index < 60; index++) insert.run(`active-${index}`, "signal_extraction", "a", "running", "2026-10-26T00:00:00Z");
    insert.run("old-failed", "signal_extraction", "a", "failed", "2026-08-01T00:00:00Z");
    insert.run("new-success", "dossier_composition", "a", "succeeded", "2026-10-25T00:00:00Z");
    insert.run("archived-review", "signal_extraction", "b", "awaiting_review", "2026-10-24T00:00:00Z");
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>("lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } });
    const repository = new D1CompetitiveIntelligenceRepository(f.db);
    const history = await repository.listOperations({ history: true, limit: 2 });
    assert.deepEqual(Array.from(history, (row) => row.id), ["new-success", "archived-review"]);
    assert.equal((await repository.listOperations({ active: true, limit: 200 })).length, 60);
    assert.ok((await repository.listOperations({ limit: 50 })).every((row) => row.state === "running"), "default priority unchanged");
    assert.equal((await repository.listOperations({ history: true, companyId: "a" })).length, 2);
  } finally { f.sqlite.close(); }
});

async function resolveServerTree(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(async (child, index) => {
    const resolved = await resolveServerTree(child);
    return isValidElement(resolved) ? cloneElement(resolved, { key: index }) : resolved;
  }));
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  if (typeof node.type === "function") return resolveServerTree(await (node.type as (props: unknown) => ReactNode | Promise<ReactNode>)(node.props));
  return createElement(node.type, node.props, await resolveServerTree(node.props.children));
}

test("every dashboard view labels its actual query window; historical operations and policy sample ignore spend range", async () => {
  const calls: { name: string; args: unknown }[] = [];
  const box = ({ title, label, value, hint, description, children, actions }: { title?: ReactNode; label?: string; value?: string; hint?: string; description?: string; children?: ReactNode; actions?: ReactNode }) => createElement("section", null, title, label, value, hint, description, children, actions);
  const { default: page } = loadServerModule<typeof import("../app/(rail)/dashboards/page")>("app/(rail)/dashboards/page.tsx", {
    "../../../components/rail/primitives": { Card: box, PageHeader: box, StatTile: box, TabLinks: box, Pill: box, Unavailable: box, ButtonLink: box },
    "../../../components/rail/charts": { DataTable: ({ rows }: { rows: ReactNode[][] }) => createElement("div", null, Children.toArray(rows.flat())), BarList: box, ColumnChart: box },
    "../../../lib/ai-routing/service": { getServerAiQuotaAdvisor: () => ({ listScopes: async () => [] }) },
    "../../../lib/ai-routing/usage-summary": { getRoutingSummary: async (start: Date, end: Date) => { calls.push({ name: "routing", args: [start, end] }); return { totals: { runs: 0, attempts: 0, succeededAttempts: 0, fallbackRuns: 0 }, models: [], tasks: [], failures: [] }; } },
    "../../../lib/competitive-intelligence/repository": { getCiRepository: () => ({
      listOperations: async (options: unknown) => { calls.push({ name: "operations", args: options }); return []; },
      listOperationalIssues: async (options: unknown) => { calls.push({ name: "issues", args: options }); return []; },
      signals: { listFeedbackEvents: async (options: unknown) => { calls.push({ name: "policy", args: options }); return []; } },
    }) },
    "../../../lib/competitive-intelligence/feedback-aggregation": { aggregateFeedback, renderFeedbackReportMarkdown },
    "cloudflare:workers": { env: {} },
    "../../../lib/cost-lab-data": {
      getCostLabCostOverview: async (period: unknown) => { calls.push({ name: "spend", args: period }); return { summary: { totalEvents: 0, estimated: 0, confirmed: 0, successfulSpend: 0, unresolvedEvents: 0 }, workflowSpend: [], costPerSuccessfulOperation: [] }; },
      getSpendTotalRows: async (period: unknown) => { calls.push({ name: "spend_totals", args: period }); return []; },
    },
    "../../../lib/provider-credits": { readCreditRows: async () => [] },
    "../../../lib/cost-periods": { resolveCostPeriodSelection },
    "../../../lib/dashboard-format": dashboardFormat,
    "../../../lib/monitoring": { logFailure() { throw new Error("No fixture failures expected"); } },
  });
  for (const view of ["operations", "policy", "spend", "routing"]) {
    const html = renderToStaticMarkup(await resolveServerTree(await page({ searchParams: Promise.resolve({ view, range: "14d" }) })));
    if (view === "operations") {
      assert.match(html, /across all dates/);
      assert.match(html, /latest 50 history/);
      assert.ok(calls.some(({ name, args }) => name === "operations" && JSON.stringify(args) === JSON.stringify({ history: true, limit: 50 })));
    } else if (view === "policy") {
      assert.match(html, /latest 5,000/);
      assert.match(html, /across all dates/);
      assert.match(html, /Decisions in loaded sample/);
      assert.match(html, /bounded sample, not a complete lifetime report/);
      assert.match(html, /up to 20,000 decisions; it can differ from this sample/);
    } else {
      assert.match(html, /\(UTC\)/);
      const query = calls.find(({ name }) => name === view)!;
      const args = query.args as { start: Date; endExclusive: Date } | Date[];
      const [start, end] = Array.isArray(args) ? args : [args.start, args.endExclusive];
      assert.equal((end.getTime() - start.getTime()) / 86_400_000, 14);
      if (view === "routing") assert.match(html, /rolling window, not the selected reporting period/);
      else {
        assert.match(html, /successful priced usage events, not completed operations/);
        const totals = calls.find(({ name }) => name === "spend_totals")!.args as { start: Date; endExclusive: Date };
        assert.equal((totals.endExclusive.getTime() - totals.start.getTime()) / 86_400_000, 14);
      }
    }
  }
});
