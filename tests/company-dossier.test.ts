import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import {
  auditDossierCitations,
  composeDossier,
  DOSSIER_CHANGE_WINDOW_DAYS,
  DOSSIER_SECTIONS,
  validateProseGroups,
} from "../lib/competitive-intelligence/dossier-composition";
import { D1DossierRepository, leadExcerpt } from "../lib/competitive-intelligence/dossier-repository";
import { DossierService } from "../lib/competitive-intelligence/dossier-service";
import { buildSourceRegister } from "../lib/competitive-intelligence/source-register";
import type { AiReasoningRouter } from "../lib/ai-routing/router";
import type { CiSource } from "../lib/competitive-intelligence/types";
import { briefReadiness } from "../lib/competitive-intelligence/stakeholder-brief";

const now = new Date("2026-10-19T12:00:00.000Z");
const day = (offset: number) => new Date(now.getTime() - offset * 86_400_000).toISOString();
const same = (actual: unknown, expected: unknown, message?: string) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message ?? "values must match");

// --- Declarations ------------------------------------------------------------

test("the dossier declares the eight sections of plan 5.A with audiences and D2 windows", () => {
  same(DOSSIER_SECTIONS.map((section) => [section.key, section.position, section.audience, section.windowDays]), [
    ["snapshot", 1, ["product", "sales", "am_cs", "support", "marketing"], 365],
    ["promise", 2, ["marketing", "sales"], 365],
    ["product", 3, ["product", "sales"], 365],
    ["how_it_works", 4, ["support", "am_cs", "sales"], 365],
    ["market_presence", 5, ["marketing"], 365],
    ["what_is_changing", 6, ["product", "sales", "am_cs", "support", "marketing"], DOSSIER_CHANGE_WINDOW_DAYS],
    ["source_register", 7, ["marketing", "product"], 365],
    ["open_gaps", 8, ["marketing"], 365],
  ]);
  same(DOSSIER_SECTIONS.map((section) => section.readiness.requirements.map((requirement) => [requirement.key, requirement.min])), [
    [], [["selfDescriptionSignals", 3]], [["productItems", 3]], [["mechanismEvidence", 2]], [["presenceItems", 1]], [["recentChanges", 1]], [], [],
  ]);
});

test("prose validation drops uncited groups, unknown ids and numbers absent from the cited material", () => {
  const material = [
    { id: "knowledge:k1", text: "Acme sells invoice automation to 4,000 finance teams" },
    { id: "evidence:e1", text: "Docs — Getting started" },
  ];
  const { kept, dropped } = validateProseGroups({
    groups: [
      { text: "Acme sells invoice automation to 4,000 finance teams.", citations: ["knowledge:k1"] },
      { text: "Acme is the market leader.", citations: [] },
      { text: "Acme was founded long ago.", citations: ["knowledge:missing"] },
      { text: "Acme has 9,000 customers.", citations: ["knowledge:k1"] },
      { text: "Acme sells invoice automation to 4,000 finance teams.", citations: ["knowledge:k1", "evidence:e1"] },
      { text: "   ", citations: ["knowledge:k1"] },
    ],
  }, material);
  same(kept, [{ text: "Acme sells invoice automation to 4,000 finance teams.", citations: ["knowledge:k1"] }]);
  same(dropped.map((entry) => entry.reason), ["no_valid_citation", "unknown_citation", "unsupported_number", "duplicate", "empty_text"]);
  same(validateProseGroups("not json", material), { kept: [], dropped: [] });
});

test("a lead excerpt is an exact substring of the normalized text", () => {
  const text = "word ".repeat(100).trim();
  const excerpt = leadExcerpt(text);
  assert.ok(excerpt.length <= 240 && text.startsWith(excerpt));
  assert.equal(leadExcerpt("short text"), "short text");
});

// --- Real D1 fixtures --------------------------------------------------------

type Fixture = Awaited<ReturnType<typeof open>>;

async function open(options: { router?: AiReasoningRouter | null } = {}) {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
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
  const dossiers = new D1DossierRepository(db as unknown as D1Database, ci);
  let counter = 0;
  const id = () => `id-${++counter}`;
  const router = options.router === undefined ? null : options.router;
  const service = new DossierService({ ci, dossiers, resolveRouter: router ? () => router : null, now: () => now, id });
  const run = (sql: string, ...params: unknown[]) => db.prepare(sql).bind(...params).run();
  await run(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`, day(400), day(400));
  await run(`INSERT INTO ci_company_profile_scan_runs (id, company_id, trigger, status, company_updated_at, instruction_version, schema_version, scan_version, started_at)
    VALUES ('scan-1', 'acme', 'initial', 'completed', ?, '1', '1', '1', ?)`, day(30), day(30));
  return { mf, db, ci, dossiers, service, run, id };
}

async function addEvidence(f: Fixture, input: { id: string; content: string; url?: string; title?: string; sourceId?: string | null; publishedAt?: string | null; retrievedAt?: string }) {
  await f.run(`INSERT INTO ci_evidence (id, company_id, source_id, original_url, canonical_url, title, published_at, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
    VALUES (?, 'acme', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  input.id, input.sourceId ?? null, input.url ?? `https://acme.com/${input.id}`, input.url ?? `https://acme.com/${input.id}`, input.title ?? input.id,
  input.publishedAt ?? null, input.retrievedAt ?? day(10), input.content, input.content, `${input.id}-o`, `${input.id}-n`);
}

async function addKnowledge(f: Fixture, input: { id: string; topic: string; statement: string; evidenceId: string; excerpt: string }) {
  await f.run(`INSERT INTO ci_company_knowledge_candidates (id, scan_id, company_id, topic, statement, confidence, rationale, evidence_references_json, status)
    VALUES (?, 'scan-1', 'acme', ?, ?, 90, 'sourced', '[]', 'applied')`, `cand-${input.id}`, input.topic, input.statement);
  await f.run(`INSERT INTO ci_company_knowledge_items (id, company_id, topic, statement, confidence, origin_scan_id, origin_candidate_id, created_at, updated_at)
    VALUES (?, 'acme', ?, ?, 90, 'scan-1', ?, ?, ?)`, input.id, input.topic, input.statement, `cand-${input.id}`, day(5), day(5));
  await f.run(`INSERT INTO ci_company_knowledge_item_sources (id, knowledge_item_id, evidence_id, source_url, excerpt, claim, created_at)
    VALUES (?, ?, ?, 'https://acme.com/', ?, 'claim', ?)`, `src-${input.id}`, input.id, input.evidenceId, input.excerpt, day(5));
}

async function addSource(f: Fixture, input: { id: string; url: string; sourceType?: string; reliabilityGrade?: string | null; gradeOverride?: string | null; monitoringState?: string }) {
  await f.run(`INSERT INTO ci_sources (id, company_id, source_type, label, url, canonical_url, reliability_grade, grade_override, monitoring_state, created_at, updated_at)
    VALUES (?, 'acme', ?, ?, ?, ?, ?, ?, ?, ?, ?)`, input.id, input.sourceType ?? "website", input.id, input.url, input.url,
  input.reliabilityGrade ?? null, input.gradeOverride ?? null, input.monitoringState ?? "monitor", day(60), day(60));
}

async function addInsight(f: Fixture, input: { id: string; evidenceId: string; excerpt: string; generatedAt: string; score?: number }) {
  await f.run(`INSERT INTO ci_analyses (id, company_id, evidence_id, status, instruction_version, schema_version, analysis_version, generated_at)
    VALUES (?, 'acme', ?, 'completed', '1', '1', '1', ?)`, `analysis-${input.id}`, input.evidenceId, input.generatedAt);
  await f.run(`INSERT INTO ci_insights (id, company_id, analysis_id, title, summary, strategic_importance, relevance, confidence, novelty, recency, evidence_quality, final_score, ranking_policy_version, rationale, generated_at)
    VALUES (?, 'acme', ?, ?, 'Summary of the change', 70, 70, 70, 70, 70, 70, ?, '1', 'r', ?)`, input.id, `analysis-${input.id}`, `Insight ${input.id}`, input.score ?? 70, input.generatedAt);
  await f.run("INSERT INTO ci_insight_evidence (insight_id, evidence_id, excerpt, claim) VALUES (?, ?, ?, 'claim')", input.id, input.evidenceId, input.excerpt);
}

async function addSignal(f: Fixture, input: { id: string; claimType: number; state?: string; evidenceId: string; excerpt: string }) {
  await f.run("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at) VALUES (?, 'acme', ?, ?, ?, 80, ?, ?)",
    input.id, `Signal ${input.id}`, `signal ${input.id}`, input.claimType, input.state ?? "accepted", day(3));
  await f.run("INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, created_at) VALUES (?, ?, ?, ?, ?)", input.id, input.evidenceId, `${input.evidenceId}:span-001`, input.excerpt, day(3));
}

async function addEvent(f: Fixture, input: { id: string; type: string; date: string; evidenceId: string; excerpt: string; state?: string }) {
  await f.run("INSERT INTO ci_events (id, company_id, event_date, date_precision, event_type, description, state, origin, created_at) VALUES (?, 'acme', ?, 'day', ?, ?, ?, 'extracted', ?)",
    input.id, input.date, input.type, `Event ${input.id}`, input.state ?? "accepted", day(1));
  await f.run("INSERT INTO ci_event_evidence (event_id, evidence_id, excerpt, created_at) VALUES (?, ?, ?, ?)", input.id, input.evidenceId, input.excerpt, day(1));
}

async function compose(f: Fixture) {
  const company = await f.ci.getCompany("acme");
  return composeDossier(await f.dossiers.loadInputs(company!), now);
}

const section = (composed: { sections: Array<{ key: string }> }, key: string) =>
  composed.sections.find((item) => item.key === key) as ReturnType<typeof composeDossier>["sections"][number];

// --- Gates -----------------------------------------------------------------

test("a homepage-only company renders the snapshot and every other section as an explicit gap list", async () => {
  const f = await open();
  try {
    await addEvidence(f, { id: "home", content: "Acme builds invoice automation for finance teams." });
    const composed = await compose(f);
    const ready = composed.sections.filter((item) => item.readiness === "ready").map((item) => item.key);
    same(ready, ["snapshot", "source_register", "open_gaps"]);
    for (const key of ["promise", "product", "how_it_works", "market_presence", "what_is_changing"]) {
      const item = section(composed, key);
      assert.ok(item.gaps.length > 0, `${key} lists what is missing`);
      same(item.items, [], `${key} renders no material while insufficient`);
    }
    assert.match(section(composed, "promise").gaps.join(" "), /accepted claim-type 2 \(self-description\) signals are required; 0 are available/);
    assert.equal(section(composed, "market_presence").note, null, "the real events migration is installed");
    const gaps = section(composed, "open_gaps").gaps;
    assert.ok(gaps.some((gap) => /What they promise \(unanswered: What do they promise, how, and to whom\?\)/.test(gap)));
    assert.ok(gaps.some((gap) => /How the product works/.test(gap)));
    same(auditDossierCitations(composed), []);
  } finally {
    await f.mf.dispose();
  }
});

test("how it works needs two distinct documentation or support evidence records graded B/C with claim type 1 or 3", async () => {
  const f = await open();
  try {
    await addSource(f, { id: "docs", url: "https://docs.acme.com/guide", sourceType: "documentation" });
    await addEvidence(f, { id: "doc-1", sourceId: "docs", url: "https://docs.acme.com/guide", content: "Connect your ERP through the API in three steps." });
    assert.equal(section(await compose(f), "how_it_works").readiness, "insufficient");
    // A second version with identical normalized text is not a second distinct record.
    await f.run(`INSERT INTO ci_evidence (id, company_id, source_id, version_number, original_url, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES ('doc-1b', 'acme', 'docs', 2, 'https://docs.acme.com/guide', 'doc again', ?, 'x', 'x', 'doc-1b-o', 'doc-1-n')`, day(9));
    assert.equal(section(await compose(f), "how_it_works").counts.mechanismEvidence, 1);
    await addEvidence(f, { id: "help-1", url: "https://help.acme.com/articles/sync", content: "Sync runs every fifteen minutes." });
    const ready = section(await compose(f), "how_it_works");
    assert.equal(ready.readiness, "ready");
    assert.equal(ready.items.length, 2);
    assert.ok(ready.items.every((item) => item.refs[0].startsWith("evidence:")));
    // An override to an official record (A) takes the docs source out of the mechanism gate.
    await f.run("UPDATE ci_sources SET grade_override = 'A1' WHERE id = 'docs'");
    assert.equal(section(await compose(f), "how_it_works").readiness, "insufficient");
  } finally {
    await f.mf.dispose();
  }
});

test("promise needs three accepted claim-type 2 signals; product counts product knowledge and claim-type 1 signals", async () => {
  const f = await open();
  try {
    await addEvidence(f, { id: "home", content: "We are the leading invoice platform. Pricing starts at 99 per month." });
    await addSignal(f, { id: "s1", claimType: 2, evidenceId: "home", excerpt: "We are the leading invoice platform." });
    await addSignal(f, { id: "s2", claimType: 2, evidenceId: "home", excerpt: "We are the leading invoice platform." });
    await addSignal(f, { id: "s3", claimType: 2, state: "proposed", evidenceId: "home", excerpt: "We are the leading invoice platform." });
    let composed = await compose(f);
    assert.equal(section(composed, "promise").readiness, "insufficient");
    assert.equal(section(composed, "promise").counts.selfDescriptionSignals, 2, "proposed signals do not count");
    await addSignal(f, { id: "s4", claimType: 2, state: "edited", evidenceId: "home", excerpt: "We are the leading invoice platform." });
    composed = await compose(f);
    assert.equal(section(composed, "promise").readiness, "ready");
    assert.match(section(composed, "promise").note ?? "", /what they promise, not what the product verifiably does/);

    await addKnowledge(f, { id: "k1", topic: "product", statement: "Invoice capture", evidenceId: "home", excerpt: "leading invoice platform" });
    await addKnowledge(f, { id: "k2", topic: "product", statement: "Approval flows", evidenceId: "home", excerpt: "leading invoice platform" });
    assert.equal(section(await compose(f), "product").readiness, "insufficient");
    await addSignal(f, { id: "s5", claimType: 1, evidenceId: "home", excerpt: "Pricing starts at 99 per month." });
    const product = section(await compose(f), "product");
    assert.equal(product.readiness, "ready");
    same(product.items.map((item) => item.refs[0]).sort(), ["knowledge:k1", "knowledge:k2", "signal:s5"]);
  } finally {
    await f.mf.dispose();
  }
});

test("market presence and what is changing read accepted events and recent insights inside the 90-day window", async () => {
  const f = await open();
  try {
    await addEvidence(f, { id: "news", content: "Acme keynoted FinanceCon. Acme shipped version 4.", publishedAt: day(20) });
    await addEvidence(f, { id: "old", content: "Acme shipped version 2 long ago.", publishedAt: day(500), retrievedAt: day(500) });
    await addEvent(f, { id: "ev-old", type: "release", date: day(200).slice(0, 10), evidenceId: "old", excerpt: "Acme shipped version 2" });
    await addEvent(f, { id: "ev-rejected", type: "event_appearance", date: day(10).slice(0, 10), evidenceId: "news", excerpt: "Acme keynoted FinanceCon", state: "rejected" });
    let composed = await compose(f);
    assert.equal(section(composed, "what_is_changing").readiness, "insufficient", "an event older than 90 days does not count");
    assert.equal(section(composed, "market_presence").readiness, "insufficient", "rejected events do not count");
    await addEvent(f, { id: "ev-key", type: "event_appearance", date: day(10).slice(0, 10), evidenceId: "news", excerpt: "Acme keynoted FinanceCon" });
    await addInsight(f, { id: "i-old", evidenceId: "old", excerpt: "Acme shipped version 2", generatedAt: day(120) });
    await addInsight(f, { id: "i-new", evidenceId: "news", excerpt: "Acme shipped version 4", generatedAt: day(15), score: 80 });
    composed = await compose(f);
    const presence = section(composed, "market_presence");
    assert.equal(presence.readiness, "ready");
    same(presence.items.map((item) => item.refs[0]), ["event:ev-key"]);
    const changing = section(composed, "what_is_changing");
    assert.equal(changing.readiness, "ready");
    same(changing.items.map((item) => item.refs[0]), ["event:ev-key", "insight:i-new"]);
    assert.equal(changing.stale, false);
    same(auditDossierCitations(composed), []);
  } finally {
    await f.mf.dispose();
  }
});

test("a section whose newest cited evidence is older than its window is stale and listed in open gaps", async () => {
  const f = await open();
  try {
    await addEvidence(f, { id: "old-doc", url: "https://docs.acme.com/a", content: "Old docs page.", publishedAt: day(500), retrievedAt: day(500) });
    await addEvidence(f, { id: "old-help", url: "https://help.acme.com/b", content: "Old help page.", publishedAt: day(450), retrievedAt: day(450) });
    const composed = await compose(f);
    const how = section(composed, "how_it_works");
    assert.equal(how.readiness, "ready");
    assert.equal(how.stale, true);
    assert.equal(how.newestEvidenceAt, day(450));
    assert.ok(section(composed, "open_gaps").gaps.some((gap) => /How the product works: the newest cited evidence .* older than the 365-day window/.test(gap)));
  } finally {
    await f.mf.dispose();
  }
});

// --- Service: operation, prose, versions, archive -----------------------------

function fakeRouter(output: (input: { section: { key: string }; material: Array<{ id: string; text: string }> }) => unknown) {
  const calls: string[] = [];
  const router = {
    async execute(request: { taskId: string; input: { section: { key: string }; material: Array<{ id: string; text: string }> } }) {
      calls.push(request.input.section.key);
      return {
        taskId: request.taskId, moduleId: "competitor-intelligence", status: "completed", output: output(request.input),
        selectedProviderId: "fake", selectedModelId: "fake-1", attempts: [], validation: { passed: true, checks: [] },
        routing: { policyVersion: "test", reasonCode: "SELECTED", explanation: "" }, usage: { latencyMs: 1 },
      };
    },
  };
  return { router: router as unknown as AiReasoningRouter, calls };
}

async function seedSnapshot(f: Fixture) {
  await addEvidence(f, { id: "home", content: "Acme builds invoice automation for 4,000 finance teams." });
  await addKnowledge(f, { id: "k1", topic: "positioning", statement: "Invoice automation for finance teams", evidenceId: "home", excerpt: "invoice automation for 4,000 finance teams" });
}

test("composition is a dossier_composition operation; uncited AI groups are dropped and reported, zero remain uncited", async () => {
  const { router, calls } = fakeRouter(({ material }) => ({
    groups: [
      { text: "Acme builds invoice automation for 4,000 finance teams.", citations: [material.find((entry) => entry.id.startsWith("knowledge:"))?.id ?? material[0].id] },
      { text: "Acme dominates the market.", citations: [] },
      { text: "Acme has 12 offices.", citations: [material[0].id] },
      { text: "Acme is profitable.", citations: ["insight:invented"] },
    ],
  }));
  const f = await open({ router });
  try {
    await seedSnapshot(f);
    const result = await f.service.compose("acme");
    same(calls, ["snapshot"], "one structured task per ready prose section");
    assert.equal(result.compositionMode, "ai_prose");
    const report = result.proseReport.sections.snapshot;
    assert.equal(report.kept, 1);
    same(report.dropped.map((entry) => entry.reason), ["no_valid_citation", "unsupported_number", "unknown_citation"]);
    assert.equal(result.proseReport.uncitedAfterValidation, 0);
    const stored = await f.dossiers.getDossier("acme", result.version);
    assert.ok(stored);
    same(auditDossierCitations({ sections: stored!.sections, citations: Object.assign({}, ...stored!.sections.map((item) => item.citations)) }), []);
    assert.match(stored!.markdown, /AI prose over accepted material/);
    assert.match(stored!.markdown, /Acme builds invoice automation for 4,000 finance teams\. \[knowledge:k1\]/);
    assert.doesNotMatch(stored!.markdown, /dominates|12 offices|profitable/);
    same(stored!.evidence.map((row) => [row.evidenceId, row.sectionKey]), [["home", "snapshot"]]);
    const operation = await f.db.prepare("SELECT operation_type AS type, state, result_route AS route FROM ci_operations WHERE id = ?").bind(result.operationId).first<{ type: string; state: string; route: string }>();
    same(operation, { type: "dossier_composition", state: "succeeded", route: "/competitive-intelligence/companies/acme?tab=dossier&version=1" });
    same((await f.ci.listEvidenceProducts("home")).map((product) => product.type), ["dossier"]);
  } finally {
    await f.mf.dispose();
  }
});

test("no eligible model gives a deterministic dossier labelled as such", async () => {
  const router = {
    async execute(request: { taskId: string }) {
      return { taskId: request.taskId, moduleId: "competitor-intelligence", status: "unresolved", attempts: [], validation: { passed: false, checks: [] },
        routing: { policyVersion: "test", reasonCode: "NO_ELIGIBLE_MODEL", explanation: "" }, usage: { latencyMs: 0 }, failureCode: "NO_ELIGIBLE_MODEL", unresolvedReason: "No eligible model was available." };
    },
  } as unknown as AiReasoningRouter;
  const f = await open({ router });
  try {
    await seedSnapshot(f);
    const result = await f.service.compose("acme");
    assert.equal(result.compositionMode, "deterministic");
    assert.match(result.proseReport.reason ?? "", /No eligible model/);
    const stored = await f.dossiers.getDossier("acme", 1);
    assert.match(stored!.markdown, /Deterministic dossier: structured lists from accepted material, no AI prose\./);
    assert.ok(stored!.sections.every((item) => item.prose.length === 0 && item.proseMode === "deterministic"));
    const op = await f.db.prepare("SELECT message FROM ci_operations WHERE id = ?").bind(result.operationId).first<{ message: string }>();
    assert.match(op!.message, /deterministic dossier \(No eligible model/);
  } finally {
    await f.mf.dispose();
  }
});

const REQUEST = "22222222-2222-4222-8222-222222222222";

test("a replayed composition request shares one operation and one version, and status is read without composing", async () => {
  const f = await open();
  try {
    await seedSnapshot(f);
    same(await f.service.composeResult("acme", REQUEST), { status: "not_started", operationId: null, message: "No saved composition was found for this request." });
    const first = await f.service.composeRequest("acme", REQUEST);
    const replay = await f.service.composeRequest("acme", REQUEST);
    assert.equal(first.status, "succeeded");
    assert.equal(first.version, 1);
    assert.equal(replay.status, "succeeded");
    assert.equal(replay.version, 1);
    assert.equal(replay.operationId, first.operationId);
    assert.equal((await f.dossiers.listDossiers("acme")).length, 1, "a replay never adds a second version");
    const read = await f.service.composeResult("acme", REQUEST);
    assert.equal(read.status, "succeeded");
    assert.equal(read.noMaterialChange, false);
    // The same reference for another company is a different request.
    same((await f.service.composeResult("other", REQUEST)).status, "not_started");
    // An explicit new request composes again and records no material change.
    const next = await f.service.composeRequest("acme", "33333333-3333-4333-8333-333333333333");
    assert.equal(next.version, 2);
    assert.equal(next.noMaterialChange, true);
  } finally {
    await f.mf.dispose();
  }
});

test("a failed or stalled composition is recoverable by request ID", async () => {
  const f = await open();
  try {
    await seedSnapshot(f);
    await f.run(`INSERT INTO ci_operations (id, operation_type, correlation_key, state, stage, message, initiator, company_id, created_at, heartbeat_at)
      VALUES ('op-failed', 'dossier_composition', ?, 'failed', 'failed', 'Dossier composition failed without changing evidence or earlier versions.', 'user', 'acme', ?, ?)`,
    `dossier-compose:${REQUEST}:acme`, now.toISOString(), now.toISOString());
    const failed = await f.service.composeResult("acme", REQUEST);
    assert.equal(failed.status, "failed");
    assert.match(failed.message, /without changing evidence or earlier versions/);
    const stale = "44444444-4444-4444-8444-444444444444";
    const old = new Date(now.getTime() - 20 * 60_000).toISOString();
    await f.run(`INSERT INTO ci_operations (id, operation_type, correlation_key, state, stage, message, initiator, company_id, created_at, heartbeat_at)
      VALUES ('op-stale', 'dossier_composition', ?, 'running', 'prose_synthesis', 'Composing.', 'user', 'acme', ?, ?)`,
    `dossier-compose:${stale}:acme`, old, old);
    assert.equal((await f.service.composeResult("acme", stale)).status, "stale");
    assert.equal((await f.dossiers.listDossiers("acme")).length, 0, "status reads never compose");
  } finally {
    await f.mf.dispose();
  }
});

test("an accepted event with no stored evidence is disclosed in What is changing now, not silently dropped", async () => {
  const f = await open();
  try {
    await addEvidence(f, { id: "home", content: "Acme builds invoice automation for finance teams." });
    await addEvent(f, { id: "cited", type: "release", date: day(10).slice(0, 10), evidenceId: "home", excerpt: "invoice automation" });
    await f.run("INSERT INTO ci_events (id, company_id, event_date, date_precision, event_type, description, state, origin, manual_note, created_at) VALUES ('manual', 'acme', ?, 'day', 'release', 'Acme releases Reporting 2.0', 'accepted', 'manual', 'from release notes', ?)", day(5).slice(0, 10), day(1));
    await f.run("INSERT INTO ci_events (id, company_id, event_date, date_precision, event_type, description, state, origin, manual_note, created_at) VALUES ('old-manual', 'acme', '2020-01-01', 'day', 'release', 'Acme releases Reporting 1.0', 'accepted', 'manual', 'from release notes', ?)", day(1));
    const changing = section(await compose(f), "what_is_changing");
    assert.equal(changing.items.length, 1, "only cited events are stated");
    assert.match(changing.note ?? "", /1 accepted event in this window is on the Timeline but left out here because it cites no stored evidence: Acme releases Reporting 2\.0\./);
    assert.doesNotMatch(changing.note ?? "", /1\.0/, "events outside the window are not mentioned");
    assert.match(changing.note ?? "", /Context › Changes lists them/);
  } finally {
    await f.mf.dispose();
  }
});

test("recomposing without new accepted material adds a version marked no material change", async () => {
  const { router, calls } = fakeRouter(({ material }) => ({ groups: [{ text: "Acme builds invoice automation.", citations: [material[0].id] }] }));
  const f = await open({ router });
  try {
    await seedSnapshot(f);
    const first = await f.service.compose("acme");
    const second = await f.service.compose("acme");
    assert.equal(first.noMaterialChange, false);
    assert.equal(second.version, 2);
    assert.equal(second.noMaterialChange, true);
    same(calls, ["snapshot"], "no new AI call when nothing material changed");
    assert.equal(second.proseReport.reusedFromVersion, 1);
    const list = await f.dossiers.listDossiers("acme");
    same(list.map((item) => [item.version, item.status, item.noMaterialChange]), [[2, "active", true], [1, "superseded", false]]);
    assert.match((await f.dossiers.getDossier("acme", 2))!.markdown, /No material change since the previous version/);
    await addKnowledge(f, { id: "k2", topic: "pricing", statement: "Usage-based pricing", evidenceId: "home", excerpt: "invoice automation" });
    const third = await f.service.compose("acme");
    assert.equal(third.noMaterialChange, false);
    // A grade change in the register is material too.
    await addSource(f, { id: "blog", url: "https://acme.com/blog" });
    assert.equal((await f.service.compose("acme")).noMaterialChange, false);
    await f.run("UPDATE ci_sources SET grade_override = 'B2' WHERE id = 'blog'");
    assert.equal((await f.service.compose("acme")).noMaterialChange, false);
    assert.equal((await f.service.compose("acme")).noMaterialChange, true);
  } finally {
    await f.mf.dispose();
  }
});

test("archived companies keep readable, labelled dossiers and refuse recomposition", async () => {
  const f = await open();
  try {
    await seedSnapshot(f);
    await f.service.compose("acme");
    await f.run("UPDATE ci_companies SET status = 'archived' WHERE id = 'acme'");
    await assert.rejects(f.service.compose("acme"), (error: Error & { code?: string; status?: number }) => error.code === "DOSSIER_ARCHIVED_READ_ONLY" && error.status === 409);
    const stored = await f.dossiers.getDossier("acme", 1);
    assert.equal(stored?.companyStatus, "archived");
    assert.equal(stored?.version, 1);
    same((await f.dossiers.listDossiers("acme")).length, 1, "no version was added");
    same((await f.dossiers.listLatestDossiers()).length, 0, "archived companies leave the default index");
    same((await f.dossiers.listLatestDossiers({ includeArchived: true })).map((item) => item.companyStatus), ["archived"]);
    const operations = await f.db.prepare("SELECT COUNT(*) AS n FROM ci_operations WHERE company_id = 'acme'").first<{ n: number }>();
    assert.equal(operations?.n, 1, "a refused recomposition does not open an operation");
  } finally {
    await f.mf.dispose();
  }
});

test("only citations whose excerpt is in the stored evidence text are kept", async () => {
  const f = await open();
  try {
    await addEvidence(f, { id: "home", content: "Acme builds invoice automation." });
    await addKnowledge(f, { id: "k-bad", topic: "product", statement: "Bad excerpt", evidenceId: "home", excerpt: "this text is not in the evidence" });
    const result = await f.service.compose("acme");
    assert.equal(result.proseReport.rejectedCitations, 1);
    same((await f.dossiers.getDossier("acme", 1))!.evidence, []);
  } finally {
    await f.mf.dispose();
  }
});

// --- Source register -----------------------------------------------------------

test("readiness is persisted at composition, superseded outputs remain history and legacy rows stay unverified", async () => {
  const f = await open();
  try {
    const Service = loadCiService();
    const service = new Service({ repository: f.ci, now: () => now, id: f.id });
    const insufficient = await service.generateBrief("acme");
    const first = await f.ci.getBrief(insufficient.briefId);
    assert.equal(first?.readiness?.status, "insufficient");
    assert.equal(briefReadiness(first!).status, "insufficient");
    await addEvidence(f, { id: "ready-e1", content: "First independent source." });
    await addEvidence(f, { id: "ready-e2", content: "Second independent source." });
    await addInsight(f, { id: "ready-insight", evidenceId: "ready-e1", excerpt: "First independent source.", generatedAt: day(1) });
    const generated = await service.generateBrief("acme");
    const persisted = await f.ci.getBrief(generated.briefId);
    assert.equal(briefReadiness(persisted!).status, "ready");
    const rows = await f.ci.listBriefs("acme");
    same(rows.find((row) => row.id === generated.briefId)?.readiness, JSON.parse(JSON.stringify(persisted?.readiness)));
    assert.equal(rows.find((row) => row.id === insufficient.briefId)?.status, "superseded");
    await f.run("UPDATE ci_briefs SET readiness_json = NULL WHERE id = ?", generated.briefId);
    assert.equal(briefReadiness((await f.ci.getBrief(generated.briefId))!).status, "unverified");
    assert.match((await f.ci.getBrief(insufficient.briefId))!.contentMarkdown, /insufficient|not ready/i);
  } finally { await f.mf.dispose(); }
});

test("exact source candidate decisions persist without capture, reuse sources and respect access/archive boundaries", async () => {
  const f = await open();
  try {
    const Service = loadCiService();
    const service = new Service({ repository: f.ci, now: () => now, id: f.id });
    for (const [id, access] of [["candidate-a", "collectable"], ["candidate-b", "collectable"], ["manual", "adapter_required"]]) {
      await f.run(`INSERT INTO ci_scan_manifest (id, scan_id, requested_url, source_class, access_mode, decision, collection_status, created_at)
        VALUES (?, 'scan-1', ?, 'product_documentation', ?, 'collect_once', 'skipped', ?)`, id, `https://acme.com/${id}`, access, day(1));
    }
    const configured = await service.decideSourceCandidate("candidate-a", { decision: "monitor", url: "https://untrusted.example.com/" });
    assert.equal(configured.automaticCapture, false);
    const sources = await f.ci.listSources("acme");
    assert.equal(sources.length, 1);
    assert.equal(sources[0].canonicalUrl, "https://acme.com/candidate-a");
    assert.equal(sources[0].sourceType, "product_documentation");
    assert.equal((await service.decideSourceCandidate("candidate-a", { decision: "monitor" })).sourceId, configured.sourceId);
    assert.equal((await f.ci.listSources("acme")).length, 1);
    assert.equal((await f.ci.listEvidence({ companyId: "acme" })).length, 0);
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS count FROM ci_source_checks").first<{ count: number }>())?.count, 0);
    assert.equal((await f.ci.getSourceCandidate("candidate-b"))?.decision, "collect_once");
    await service.decideSourceCandidate("candidate-b", { decision: "ignore" });
    assert.equal((await f.ci.getSourceCandidate("candidate-b"))?.decision, "ignore");
    await assert.rejects(service.decideSourceCandidate("manual", { decision: "monitor" }), /manual access or an adapter/);
    await assert.rejects(service.decideSourceCandidate("candidate-b", { decision: "wrong" }), /Choose configure/);
    await f.run("UPDATE ci_companies SET status = 'archived' WHERE id = 'acme'");
    await assert.rejects(service.decideSourceCandidate("candidate-b", { decision: "monitor" }), /Archived/);
    await assert.rejects(service.createSource("acme", { url: "https://acme.com/new", label: "New", sourceType: "website" }), /archived/i);
    await assert.rejects(service.generateBrief("acme"), /read-only/);
  } finally { await f.mf.dispose(); }
});

test("a configured URL never hides another company's discovered source", async () => {
  const f = await open();
  try {
    await addSource(f, { id: "same-url", url: "https://shared.example.com/" });
    const source = (await f.ci.listSources("acme"))[0];
    const register = buildSourceRegister({ sources: [source], candidates: [{
      id: "other-candidate", companyId: "other", companyName: "Other", companyStatus: "active",
      requestedUrl: source.canonicalUrl, finalUrl: null, sourceClass: "blog", accessMode: "collectable",
      decision: "collect_once", evidenceId: null, createdAt: day(1),
    }] });
    assert.equal(register.length, 2);
    assert.ok(register.some((row) => row.kind === "candidate" && row.companyId === "other"));
  } finally { await f.mf.dispose(); }
});

test("the register shows a grade and monitoring state for every configured source and unmonitored candidates", async () => {
  const f = await open();
  try {
    await addSource(f, { id: "home", url: "https://acme.com/" });
    await addSource(f, { id: "docs", url: "https://docs.acme.com/", sourceType: "documentation", reliabilityGrade: "C1" });
    await addSource(f, { id: "li", url: "https://linkedin.com/company/acme", gradeOverride: "D2", monitoringState: "needs_manual_access" });
    await addEvidence(f, { id: "e-docs", sourceId: "docs", url: "https://docs.acme.com/", content: "Docs." });
    await f.run(`INSERT INTO ci_source_checks (id, source_id, status, requested_url, checked_at, duration_ms) VALUES ('chk', 'docs', 'captured', 'https://docs.acme.com/', ?, 10)`, day(2));
    await f.run(`INSERT INTO ci_scan_manifest (id, scan_id, requested_url, final_url, source_class, access_mode, decision, collection_status, created_at)
      VALUES ('m1', 'scan-1', 'https://youtube.com/@acme', NULL, 'youtube', 'adapter_required', 'needs_manual_access', 'skipped', ?),
             ('m2', 'scan-1', 'https://docs.acme.com/', NULL, 'product_documentation', 'collectable', 'monitor', 'collected', ?)`, day(30), day(30));
    const register = await f.dossiers.loadRegister({ companyId: "acme" });
    same(register.map((row) => [row.kind, row.id, row.grade.code, row.grade.origin, row.monitoringState]), [
      ["source", "docs", "C1", "recorded", "monitor"],
      ["source", "home", "C2", "default", "monitor"],
      ["source", "li", "D2", "override", "needs_manual_access"],
      ["candidate", "m1", "C2", "default", "needs_manual_access"],
    ]);
    for (const row of register) assert.match(row.grade.code, /^[A-E][1-4]$/);
    const docs = register.find((row) => row.id === "docs")!;
    assert.equal(docs.evidenceCount, 1);
    assert.equal(docs.lastSuccessAt, day(2));
    const composed = await compose(f);
    assert.equal(section(composed, "source_register").items.length, 4);
    const gaps = section(composed, "open_gaps").gaps;
    assert.ok(gaps.some((gap) => /li .*needs manual access/.test(gap)));
    assert.ok(gaps.some((gap) => /Video channel .*needs an adapter/.test(gap)));
    // Pure projection: a configured URL hides the matching candidate.
    const rows = buildSourceRegister({ sources: [], candidates: [{ id: "c", companyId: "acme", companyName: "Acme", companyStatus: "active", requestedUrl: "https://a.com/x", finalUrl: null, sourceClass: "blog", accessMode: "collectable", decision: "collect_once", evidenceId: null, createdAt: day(1) }] });
    same(rows.map((row) => [row.kind, row.grade.code, row.monitoringState]), [["candidate", "C2", "collect_once"]]);
  } finally {
    await f.mf.dispose();
  }
});

test("a register grade override is recorded as a feedback decision", async () => {
  const f = await open();
  try {
    const Service = loadCiService();
    let counter = 0;
    const service = new Service({ repository: f.ci, now: () => now, id: () => `svc-${++counter}` });
    const source = await service.createSource("acme", { label: "Blog", url: "https://acme.com/blog", sourceType: "blog" }) as CiSource;
    await service.updateSourceRegister(source.id, { gradeOverride: "B2", reason: "Trade press syndicates it" });
    const feedback = await f.ci.listFeedback("source", source.id);
    same(feedback.map((row) => [row.decision, row.pattern.fromGrade, row.pattern.toGrade]), [["grade_override", "C2", "B2"]]);
    const row = (await f.dossiers.loadRegister({ companyId: "acme" })).find((item) => item.id === source.id);
    same([row?.grade.code, row?.grade.origin], ["B2", "override"]);
  } finally {
    await f.mf.dispose();
  }
});

test("an individual company dossier still downloads the exact stored Markdown", async () => {
  const f = await open();
  try {
    await seedSnapshot(f);
    await f.service.compose("acme");
    const latest = await f.dossiers.listLatestDossiers();
    const stored = await f.dossiers.getDossier("acme", latest[0].version);
    assert.ok(stored);
    const { GET } = loadServerModule<typeof import("../app/api/v1/competitive-intelligence/companies/[companyId]/dossiers/[version]/download/route")>(
      "app/api/v1/competitive-intelligence/companies/[companyId]/dossiers/[version]/download/route.ts", {
        "@/lib/competitive-intelligence/dossier-server": { getDossierRepository: () => f.dossiers },
        "@/lib/competitive-intelligence/http": { ciErrorResponse: (error: unknown) => { throw error; } },
        "@/lib/competitive-intelligence/types": await import("../lib/competitive-intelligence/types"),
      },
    );
    const response = await GET(new Request("https://test/download"), {
      params: Promise.resolve({ companyId: "acme", version: String(stored.version) }),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.equal(response.headers.get("content-disposition"), `attachment; filename="acme-company-dossier-v${stored.version}.md"`);
    assert.equal(await response.text(), stored.markdown);
  } finally {
    await f.mf.dispose();
  }
});

// --- Migration -----------------------------------------------------------------

test("migration 0032 adds the dossier tables without touching evidence and is wired into the local setup", async () => {
  const sql = await readFile(new URL("../drizzle/0032_dossiers.sql", import.meta.url), "utf8");
  for (const table of ["ci_dossiers", "ci_dossier_sections", "ci_dossier_evidence"]) assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS \`${table}\``));
  assert.match(sql, /`inputs_json`/);
  assert.match(sql, /`no_material_change`/);
  assert.doesNotMatch(sql, /ALTER TABLE `ci_evidence` |UPDATE `ci_evidence` |DELETE FROM `ci_evidence` /);
  const setup = await readFile(new URL("../scripts/setup-local-d1.mjs", import.meta.url), "utf8");
  assert.match(setup, /0032_dossiers\.sql/);
  assert.match(setup, /"0032_dossiers\.sql": \["ci_dossiers", "inputs_json"\]/);
  const config = await readFile(new URL("../next.config.ts", import.meta.url), "utf8");
  assert.match(config, /source: "\/competitive-intelligence\/companies\/:companyId\/dossier", destination: "\/competitive-intelligence\/companies\/:companyId\?tab=dossier"/);
});

test("Context tabs keep the overview as the default and map the legacy briefs tab to dossiers", async () => {
  const { contextHref, resolveContextTab } = await import("../lib/context-view");
  assert.equal(contextHref({ tab: "overview", scope: "a" }), "/context?scope=a");
  assert.equal(contextHref({ tab: "dossiers" }), "/context?tab=dossiers");
  assert.equal(resolveContextTab(undefined), "overview");
  assert.equal(resolveContextTab("insights"), "overview");
  assert.equal(resolveContextTab("briefs"), "dossiers");
  assert.equal(resolveContextTab(["dossiers"]), "dossiers");
});
