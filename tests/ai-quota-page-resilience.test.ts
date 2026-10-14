import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactNode } from "react";
import { Miniflare } from "miniflare";
import * as quota from "../lib/ai-routing/quota-advisor";
import { resolveCostPeriodSelection } from "../lib/cost-periods";
import * as dashboardFormat from "../lib/dashboard-format";
import { companyProfileReviewQueue } from "../lib/competitive-intelligence/profile-review-queue";

const require = createRequire(import.meta.url);
const pages = [
  ["app/(rail)/settings/page.tsx", "quotas", "Settings"],
  ["app/competitive-intelligence/companies/page.tsx", "scanCostAdvice", "Companies under watch"],
  ["app/competitive-intelligence/companies/[companyId]/page.tsx", "costAdvice", "Fixture company"],
  ["app/competitive-intelligence/evidence/[evidenceId]/page.tsx", "costAdvice", "Fixture evidence"],
  ["app/email-intake/emails/[emailId]/page.tsx", "copilotCostAdvice", "Fixture email"],
] as const;
const company = { id: "company", name: "Fixture company", status: "active", category: "competitor" };
const evidence = { id: "evidence", title: "Fixture evidence", metadata: {}, processingStatus: "completed", aliases: [], stages: [], categories: [] };
const email = { id: "email", subject: "Fixture email", candidates: [], jobs: [], corrections: [], sourceType: "forwarded", sourceBytes: 10 };
let rejectLinkEvidence = false;
const repository = new Proxy({
  authenticated: true,
  getCompany: async () => company,
  getEvidence: async () => evidence,
  getEmail: async () => email,
  listEmailLinkEvidence: async () => {
    if (rejectLinkEvidence) throw new Error("column dismissed_at does not exist");
    return [];
  },
  countActiveCompaniesByCategory: async () => ({ competitor: 0, industry_governance: 0 }),
}, { get(target, key) { if (key === "then") return undefined; return target[key as keyof typeof target] ?? (async () => []); } });

// Execute the actual page module, replacing only runtime I/O and child UI imports.
// This catches rejection of its Promise.all and validates its returned server markup.
function loadPage(path: string, advisor: () => unknown, seen: Record<string, unknown>[], warnings: unknown[]) {
  const exports: Record<string, unknown> = {};
  const ui = new Proxy({}, { get(_target, name) {
    if (name === "__esModule") return true;
    if (String(name).startsWith("format")) return () => "date";
    return (props: Record<string, unknown>) => {
      seen.push(props);
      return createElement("section", null, props.title as ReactNode, props.children as ReactNode, props.actions as ReactNode);
    };
  } });
  runInNewContext(ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, {
    exports,
    console: { warn: (warning: unknown) => warnings.push(warning) },
    URL, Date, Error,
    require: (id: string) => {
      if (id === "react/jsx-runtime") return require(id);
      if (id.endsWith("ai-routing/service")) return { getServerAiQuotaAdvisor: advisor };
      if (id.endsWith("ai-routing/quota-advisor")) return quota;
      if (id.endsWith("dashboard-format")) return dashboardFormat;
      if (id.endsWith("cost-periods")) return { resolveCostPeriodSelection };
      if (id.endsWith("profile-review-queue")) return { companyProfileReviewQueue };
      if (id.endsWith("cost-lab-data")) return { getCostLabDetail: async () => ({ budget: null, exchangeRate: null }) };
      if (id.endsWith("/repository")) return { getCiRepository: () => repository };
      if (id.endsWith("/supabase-repository")) return { getSupabaseEmailIntakeRepository: async () => repository };
      if (id === "next/navigation") return { notFound() { throw new Error("not found"); }, redirect() { throw new Error("redirect"); } };
      return ui;
    },
  }, { filename: path });
  return exports.default as (props: unknown) => Promise<ReactNode>;
}

async function renderPages(advisor: () => unknown, expectFallback: boolean) {
  for (const [path, prop, content] of pages) {
    const seen: Record<string, unknown>[] = [];
    const warnings: unknown[] = [];
    const page = loadPage(path, advisor, seen, warnings);
    const tree = await page({ params: Promise.resolve({ companyId: "company", evidenceId: "evidence", emailId: "email" }), searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(tree);
    assert.ok(html.includes(content), `${path}: primary content must render`);
    const widget = seen.find((props) => prop in props);
    assert.ok(widget, `${path}: widget boundary must be exercised`);
    assert.equal(widget[prop] === null, expectFallback, path);
    assert.equal(warnings.length, expectFallback ? 1 : 0, path);
  }
}

test("all five pages survive advisor initialization and async query failures", async () => {
  await renderPages(() => { throw new Error("binding unavailable"); }, true);
  await renderPages(() => ({
    getActionCostAdvice: async () => { throw new Error("D1_ERROR: no such table: ai_quota_scopes"); },
    listScopes: async () => { throw new Error("D1_ERROR: no such column: framework_id"); },
  }), true);
});

test("healthy quota results still reach all five page widgets", async () => {
  await renderPages(() => ({ getActionCostAdvice: async () => ({ label: "estimate" }), listScopes: async () => [] }), false);
});

test("Email Detail renders an inline fallback when the link-evidence query fails", async () => {
  rejectLinkEvidence = true;
  try {
    const seen: Record<string, unknown>[] = [];
    const warnings: unknown[] = [];
    const page = loadPage(
      "app/email-intake/emails/[emailId]/page.tsx",
      () => ({ getActionCostAdvice: async () => ({ label: "estimate" }) }),
      seen,
      warnings,
    );
    const tree = await page({ params: Promise.resolve({ emailId: "email" }) });
    const html = renderToStaticMarkup(tree);
    assert.ok(html.includes("Fixture email"), "the rest of Email Detail must still render");
    const links = seen.find((props) => "linksUnavailable" in props);
    assert.equal(links?.linksUnavailable, true);
    assert.equal(warnings.length, 1);
  } finally {
    rejectLinkEvidence = false;
  }
});

test("real local D1 without migration 0015 rejects advisor queries but all five pages render", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    // Minimal pre-0015 task schema: intentionally no framework_id or quota table.
    await db.exec("CREATE TABLE ai_task_runs (task_id TEXT, module_id TEXT, task_kind TEXT)");
    const advisor = new quota.AiQuotaAdvisor(new quota.D1AiQuotaAdvisorRepository(db as unknown as ConstructorParameters<typeof quota.D1AiQuotaAdvisorRepository>[0]), 2);
    await assert.rejects(advisor.listScopes(), /no such column|no such table/);
    await assert.rejects(advisor.getActionCostAdvice({ scopeType: "framework", scopeId: quota.CI_PROFILE_SCAN_QUOTA_SCOPE, moduleId: "competitor-intelligence", taskKind: "extraction", ceilingUsd: 0.2 }), /no such table/);
    await renderPages(() => advisor, true);
  } finally {
    await mf.dispose();
  }
});

test("real cost hint and settings widgets omit unavailable quota data", async () => {
  const { AiActionCostHint } = await import("../components/ai-quota-advisor");
  const { SettingsForm } = await import("../components/settings-form");
  assert.equal(renderToStaticMarkup(createElement(AiActionCostHint, { advice: null })), "");
  const html = renderToStaticMarkup(createElement(SettingsForm, { budget: null, exchangeRate: null, quotas: null }));
  assert.ok(html.includes("Cost &amp; currency"));
  assert.ok(html.includes("Data &amp; privacy"));
  assert.ok(!html.includes("AI task quotas"));
});
