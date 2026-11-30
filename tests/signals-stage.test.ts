import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import { recordDecision } from "../lib/competitive-intelligence/feedback";
import { aggregateFeedback, renderFeedbackReportMarkdown } from "../lib/competitive-intelligence/feedback-aggregation";
import { recordEvidenceStage } from "../lib/competitive-intelligence/stage-classification";
import {
  CI_BUYING_STAGES,
  CI_STAGE_DISAGREEMENT_PENALTY,
  CI_STAGE_POLICY_VERSION,
  resolveStage,
  stagePrior,
} from "../lib/competitive-intelligence/stage-prior";
import {
  CI_SIGNAL_RELATION_TYPES,
  normalizeSignalStatement,
} from "../lib/competitive-intelligence/signals-vocabulary";
import {
  reviewSignalCandidates,
  runSignalExtraction,
  clearSignalQueue,
  foldSignalQueue,
  validateSignalCandidates,
  type SignalContext,
} from "../lib/competitive-intelligence/signal-extraction";
import { analyzeCompanyProfileEvidence, buildCompanyProfileEvidenceSpans } from "../lib/competitive-intelligence/profile-scan";
import {
  AXIS_CANDIDATE_READINESS,
  TRENDS_READINESS,
} from "../lib/competitive-intelligence/readiness";
import {
  CI_OCCURRENCE_QUALITY_CAP,
  CI_RANKING_POLICY_VERSION,
  occurrenceQualityBonus,
  rankInsight,
} from "../lib/competitive-intelligence/ranking";
import { CI_TAXONOMY } from "../lib/competitive-intelligence/types";

const now = new Date("2026-09-30T12:00:00.000Z");
const same = (actual: unknown, expected: unknown, message?: string) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);

// --- Real D1 ---------------------------------------------------------------------

async function open() {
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
  let counter = 0;
  const id = () => `id-${++counter}`;
  const run = (sql: string, ...params: unknown[]) => db.prepare(sql).bind(...params).run();
  const first = <T,>(sql: string, ...params: unknown[]) => db.prepare(sql).bind(...params).first<T>();
  const all = async <T,>(sql: string, ...params: unknown[]) => (await db.prepare(sql).bind(...params).all<T>()).results;
  await run(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`, now.toISOString(), now.toISOString());
  return { mf, db, ci, id, run, first, all };
}

type Fixture = Awaited<ReturnType<typeof open>>;

async function addPage(f: Fixture, pageId: string, path: string, content: string, title = pageId) {
  const url = `https://acme.com${path}`;
  await f.run(`INSERT INTO ci_evidence (id, company_id, original_url, canonical_url, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
    VALUES (?, 'acme', ?, ?, ?, '2026-09-01T00:00:00.000Z', ?, ?, ?, ?)`, pageId, url, url, title, content, content, `${pageId}-o`, `${pageId}-n`);
  return { id: pageId, canonicalUrl: url, title, normalizedContent: content };
}

function routerReturning(output: unknown, extra: Record<string, unknown> = {}) {
  return {
    execute: async () => ({
      status: "completed", taskId: "task-1", output, attempts: [{}], routing: { policyVersion: "policy-1" },
      selectedProviderId: "provider-a", selectedModelId: "model-a", ...extra,
    }),
  } as never;
}

const PRICE = "Acme pricing starts at $49 per seat for finance teams.";

function signalRef(pageId: string, path: string, line = 1) {
  return { evidenceId: pageId, evidenceSpanId: `${pageId}:span-${String(line).padStart(3, "0")}`, claim: "Pricing claim", sourceUrl: `https://acme.com${path}` };
}

// --- Stage priors -----------------------------------------------------------------

test("stage priors follow path, host and title rules, and say nothing when no rule matches", () => {
  const stage = (url: string, title = "") => stagePrior({ url, title })?.slug ?? null;
  assert.equal(stage("https://acme.com/pricing"), "purchase_onboarding");
  assert.equal(stage("https://acme.com/vs/globex"), "supplier_selection");
  assert.equal(stage("https://acme.com/alternatives"), "supplier_selection");
  assert.equal(stage("https://acme.com/docs/getting-started"), "adoption_use");
  assert.equal(stage("https://help.acme.com/article/1"), "adoption_use");
  assert.equal(stage("https://acme.com/release-notes"), "adoption_use");
  assert.equal(stage("https://acme.com/security"), "validation_consensus");
  assert.equal(stage("https://acme.com/compliance/soc2"), "validation_consensus");
  assert.equal(stage("https://acme.com/customers/globex"), "validation_consensus");
  assert.equal(stage("https://acme.com/rfp-template"), "requirements_building");
  assert.equal(stage("https://acme.com/customer-success/stories"), "renewal_expansion");
  assert.equal(stage("https://acme.com/blog/post", "Acme vs Globex: which is better?"), "supplier_selection", "a title rule applies when the path says nothing");
  assert.equal(stage("https://acme.com/"), null, "the site root carries no stage");
  assert.equal(stage("https://acme.com/about"), null);
  const prior = stagePrior({ url: "https://acme.com/pricing" });
  assert.equal(prior?.ruleId, "SP-03");
  assert.equal(prior?.policyVersion, CI_STAGE_POLICY_VERSION);
});

test("disagreement lowers confidence by the fixed, versioned penalty; agreement and single sources do not", () => {
  const disagree = resolveStage({ slug: "purchase_onboarding", confidence: 0.85 }, { slug: "supplier_selection", confidence: 0.8 });
  assert.equal(disagree?.slug, "supplier_selection");
  assert.equal(disagree?.agreement, "disagree");
  assert.equal(disagree?.confidence, Math.round((0.8 - CI_STAGE_DISAGREEMENT_PENALTY) * 100) / 100);
  const agree = resolveStage({ slug: "adoption_use", confidence: 0.6 }, { slug: "adoption_use", confidence: 0.9 });
  assert.equal(agree?.agreement, "agree");
  assert.equal(agree?.confidence, 0.9);
  same(resolveStage({ slug: "adoption_use", confidence: 0.85 }, null), { slug: "adoption_use", confidence: 0.85, source: "stage_prior", agreement: "prior_only" });
  assert.equal(resolveStage({ slug: "not_a_stage", confidence: 1 }, null), null, "an unknown slug never classifies");
  assert.equal(resolveStage(null, null), null);
});

test("the vocabularies mirror the SQL that seeds and constrains them", async () => {
  const foundation = await readFile("drizzle/0029_dossier_foundation.sql", "utf8");
  const seeded = [...foundation.matchAll(/'ci-stage-[a-z-]+','([a-z_]+)'/g)].map((match) => match[1]);
  same(CI_BUYING_STAGES.map(([slug]) => slug), seeded);
  const signals = await readFile("drizzle/0031_signals.sql", "utf8");
  const check = /relation_type` text NOT NULL CHECK \(`relation_type` IN \(([^)]*)\)\)/.exec(signals)?.[1] ?? "";
  same([...CI_SIGNAL_RELATION_TYPES], check.split(",").map((item) => item.trim().replaceAll("'", "")));
});

// --- Excerpt and relation validation -------------------------------------------------

const personas = [{ id: "persona-cfo", title: "Chief Financial Officer" }];
const baseContext: SignalContext = { acceptedSignals: [], personas, eventIds: new Set(["event-1"]) };

function validate(candidates: unknown[], context: SignalContext = baseContext, options: { absorbRewordings?: boolean } = {}) {
  const page = { id: "p1", canonicalUrl: "https://acme.com/pricing", title: "Pricing", normalizedContent: `${PRICE}\nEnterprise plans include SSO.` };
  let counter = 0;
  return validateSignalCandidates(candidates, {
    evidence: [page], companyId: "acme", operationId: "op-1", context, id: () => `sig-${++counter}`, createdAt: now.toISOString(), ...options,
  });
}

const candidate = (overrides: Record<string, unknown> = {}) => ({
  statement: "Acme pricing starts at $49 per seat.",
  claimType: 1,
  confidence: 88,
  rationale: "The pricing page states it.",
  relations: [],
  matchesSignalId: null,
  evidenceReferences: [signalRef("p1", "/pricing", 1)],
  ...overrides,
});

test("a signal always resolves to the exact stored excerpt; model-supplied excerpts are never used", () => {
  const result = validate([candidate({ evidenceReferences: [{ ...signalRef("p1", "/pricing", 1), excerpt: "an invented quote" }] })]);
  assert.equal(result.candidates.length, 1);
  const stored = buildCompanyProfileEvidenceSpans([{ id: "p1", canonicalUrl: "https://acme.com/pricing", title: "Pricing", normalizedContent: `${PRICE}\nEnterprise plans include SSO.` }]);
  assert.equal(result.candidates[0]!.evidence[0]!.excerpt, stored[0]!.text);
  assert.equal(result.candidates[0]!.evidence[0]!.excerpt, PRICE);
});

test("unknown spans, evidence, URLs and claim types are rejected with a reason, not repaired", () => {
  const result = validate([
    candidate({ evidenceReferences: [signalRef("p1", "/pricing", 9)] }),
    candidate({ evidenceReferences: [{ ...signalRef("p1", "/pricing", 1), evidenceId: "other" }] }),
    candidate({ evidenceReferences: [{ ...signalRef("p1", "/pricing", 1), sourceUrl: "https://evil.example/" }] }),
    candidate({ claimType: 7 }),
    candidate({ evidenceReferences: [] }),
  ]);
  assert.equal(result.candidates.length, 0);
  same(result.rejected.map((item) => item.code), [
    "UNKNOWN_EVIDENCE_SPAN", "UNKNOWN_EVIDENCE", "SOURCE_URL_MISMATCH", "INVALID_CLAIM_TYPE", "INVALID_EVIDENCE_REFERENCES",
  ]);
});

test("relations come from controlled lists: stages and topics must be seeded slugs, personas must exist, events must exist", () => {
  const ok = validate([candidate({ relations: [
    { relationType: "buying_stage", value: "purchase_onboarding" },
    { relationType: "taxonomy_term", value: "pricing" },
    { relationType: "persona", value: "chief financial officer" },
    { relationType: "event", value: "event-1" },
    { relationType: "role", value: "CFO" },
    { relationType: "geography", value: "DACH" },
  ] })]);
  assert.equal(ok.rejected.length, 0);
  const relations = ok.candidates[0]!.relations;
  assert.equal(relations.find((item) => item.relationType === "persona")?.refId, "persona-cfo", "persona matched to the Personas id by title");
  assert.equal(relations.find((item) => item.relationType === "buying_stage")?.refId, "ci-stage-purchase-onboarding");
  assert.equal(ok.candidates[0]!.stageAi, "purchase_onboarding");
  assert.equal(ok.candidates[0]!.stagePrior, "purchase_onboarding", "the signal records the page's stage prior beside the AI stage");

  const bad = validate([
    candidate({ relations: [{ relationType: "buying_stage", value: "closing_the_deal" }] }),
    candidate({ relations: [{ relationType: "taxonomy_term", value: "vibes" }] }),
    candidate({ relations: [{ relationType: "persona", value: "Chief Imagination Officer" }] }),
    candidate({ relations: [{ relationType: "event", value: "event-404" }] }),
    candidate({ relations: [{ relationType: "mood", value: "happy" }] }),
    candidate({ relations: [{ relationType: "role", value: "  " }] }),
  ]);
  assert.equal(bad.candidates.length, 0);
  same(bad.rejected.map((item) => item.code), [
    "UNKNOWN_BUYING_STAGE", "UNKNOWN_TAXONOMY_TERM", "UNKNOWN_PERSONA", "UNKNOWN_EVENT", "UNKNOWN_RELATION_TYPE", "INVALID_RELATION",
  ]);
  // Without the timeline tables no event can be verified, so no event relation is accepted.
  const noEvents = validate([candidate({ relations: [{ relationType: "event", value: "event-1" }] })], { ...baseContext, eventIds: null });
  same(noEvents.rejected.map((item) => item.code), ["UNKNOWN_EVENT"]);
  assert.ok(CI_TAXONOMY.some(([slug]) => slug === "pricing"));
});

test("exact-normalized matches auto-link, an invented match id is dropped, and repeats in one run merge", () => {
  const context: SignalContext = { ...baseContext, acceptedSignals: [{ id: "sig-old", statement: "Acme pricing starts at $49 per seat.", normalizedStatement: normalizeSignalStatement("Acme pricing starts at $49 per seat.") }] };
  const linked = validate([candidate({ statement: "ACME pricing starts at 49 per seat" })], context);
  assert.equal(linked.candidates.length, 0);
  assert.equal(linked.autoLinked[0]?.signalId, "sig-old");
  const other = validate([
    candidate({ statement: "Enterprise plans include SSO.", matchesSignalId: "sig-made-up", evidenceReferences: [signalRef("p1", "/pricing", 2)] }),
    candidate({ statement: "enterprise plans include sso", evidenceReferences: [signalRef("p1", "/pricing", 1)] }),
  ], context);
  assert.equal(other.candidates.length, 1, "the same claim twice in one run is one candidate");
  assert.equal(other.candidates[0]!.matchesSignalId, null);
  assert.equal(other.candidates[0]!.evidence.length, 2);
});

test("restatements and slices that add no specifics fold into the accepted signal, even without the model's match", () => {
  const statement = "Oneflow is ISO 27001 and SOC 2 certified and GDPR-compliant; data never leaves the EU or is used to train external models.";
  const context: SignalContext = { ...baseContext, acceptedSignals: [{ id: "sig-old", statement, normalizedStatement: normalizeSignalStatement(statement) }] };
  const propose = (text: string, matchesSignalId: string | null = null) => validate([candidate({ statement: text, matchesSignalId })], context);
  const says = propose("Oneflow is ISO 27001 and SOC 2 certified and GDPR-compliant; Oneflow says customer data never leaves the EU or is used to train external models.");
  assert.equal(says.candidates.length, 0, "added attribution is not news");
  assert.equal(says.autoLinked[0]?.signalId, "sig-old");
  assert.equal(propose("Oneflow data never leaves the EU or is used to train external models.", "sig-old").candidates.length, 0, "a shorter version is not news");
  const tier = propose("Oneflow is ISO 27001 and SOC 2 certified and GDPR-compliant for Enterprise customers; data never leaves the EU.");
  assert.equal(tier.candidates.length, 1, "a named tier is a detail worth a review");
});

test("a proposed match that only rewords an accepted signal links without review; a real change stays in the queue", () => {
  const statement = "The Academy offers a resources hub with guides and video tutorials.";
  const context: SignalContext = { ...baseContext, acceptedSignals: [{ id: "sig-old", statement, normalizedStatement: normalizeSignalStatement(statement) }] };
  const propose = (text: string, options?: { absorbRewordings?: boolean }) => validate([candidate({ statement: text, matchesSignalId: "sig-old" })], context, options);
  const reworded = propose("The Academy is a resources hub offering guides and video tutorials.");
  assert.equal(reworded.candidates.length, 0, "a proofread is not a review item");
  assert.equal(reworded.autoLinked[0]?.signalId, "sig-old");
  assert.equal(reworded.autoLinked[0]?.reworded, true);
  const added = propose("The Academy offers a resources hub with guides and video tutorials, and live training in Germany from 2027.");
  assert.equal(added.candidates.length, 1, "a new country and date still reach a person");
  const changed = added;
  assert.equal(changed.candidates[0]!.matchesSignalId, "sig-old");
  const off = propose("The Academy is a resources hub offering guides and video tutorials.", { absorbRewordings: false });
  assert.equal(off.candidates.length, 1, "the kill switch restores the old behaviour");
});

// --- Corroboration: five pages, one signal ---------------------------------------------

test("the same pricing claim on five pages yields one accepted signal with five occurrences", async () => {
  const f = await open();
  try {
    const pages = [];
    for (const n of [1, 2, 3, 4, 5]) pages.push(await addPage(f, `p${n}`, `/pricing/${n}`, PRICE, `Pricing ${n}`));
    const store = f.ci.signals;
    const deps = (router: unknown, evidence: typeof pages) => ({
      store, getCompany: (id: string) => f.ci.getCompany(id), router: router as never, evidence, now: () => now, id: f.id,
    });
    // Run 1 proposes the signal; a reviewer accepts it.
    const first = await runSignalExtraction("acme", deps(routerReturning({ signalCandidates: [candidate({
      relations: [{ relationType: "buying_stage", value: "purchase_onboarding" }, { relationType: "role", value: "CFO" }],
      evidenceReferences: [signalRef("p1", "/pricing/1")],
    })] }), [pages[0]!]));
    assert.equal(first.status, "awaiting_review");
    assert.equal(first.candidateCount, 1);
    const [proposed] = await store.listProposedSignalsForSet("acme", first.operationId);
    const reviewed = await reviewSignalCandidates(store, { companyId: "acme", setId: first.operationId, decisions: [{ itemId: proposed!.id, decision: "accept" }], now: () => now, id: f.id });
    same(reviewed, { accepted: 1, merged: 0, rejected: 0, occurrencesAdded: 0 });
    const signalId = proposed!.id;
    // Runs 2 to 4 restate it with different punctuation: exact-normalized, so they link without review.
    for (const n of [2, 3, 4]) {
      const outcome = await runSignalExtraction("acme", deps(routerReturning({ signalCandidates: [candidate({
        statement: `acme pricing starts at 49 per seat (${n})`.replace(` (${n})`, ""), evidenceReferences: [signalRef(`p${n}`, `/pricing/${n}`)],
      })] }), [pages[n - 1]!]));
      assert.equal(outcome.status, "succeeded", "nothing new to review");
      assert.equal(outcome.autoLinkedCount, 1);
      assert.equal(outcome.occurrencesAdded, 1);
    }
    // Run 5 words it differently and the model names the match: no specifics added, so it links without review too.
    const fifth = await runSignalExtraction("acme", deps(routerReturning({ signalCandidates: [candidate({
      statement: "Pricing for Acme begins at $49 per seat", matchesSignalId: signalId, evidenceReferences: [signalRef("p5", "/pricing/5")],
    })] }), [pages[4]!]));
    assert.equal(fifth.status, "succeeded");
    assert.equal(fifth.rewordedCount, 1);

    const signals = await store.listSignals({ companyId: "acme" });
    assert.equal(signals.length, 1, "one signal, not five");
    assert.equal(signals[0]!.id, signalId);
    assert.equal(signals[0]!.occurrenceCount, 5);
    assert.equal(signals[0]!.evidence.filter((span) => span.isOccurrence).length, 4);
    same(signals[0]!.evidence.map((span) => span.evidenceId).sort(), ["p1", "p2", "p3", "p4", "p5"]);
    const states = await f.all<{ state: string; n: number }>("SELECT state, COUNT(*) AS n FROM ci_signals GROUP BY state ORDER BY state");
    same(states, [{ state: "accepted", n: 1 }], "never a second signal");
    // Contributing evidence is processed and linked to the signal (D7).
    for (const n of [1, 2, 3, 4, 5]) {
      assert.ok((await f.ci.listEvidenceProducts(`p${n}`)).some((product) => product.type === "signal" && product.id === signalId), `p${n} links to the signal`);
    }
    // Decisions were recorded as structured feedback with policy versions.
    const feedback = await store.listFeedbackEvents();
    assert.ok(feedback.some((record) => record.entityType === "signal" && record.decision === "accept" && record.policyVersions.ranking === CI_RANKING_POLICY_VERSION));
    const operations = await f.all<{ operation_type: string; state: string }>("SELECT operation_type, state FROM ci_operations ORDER BY created_at, id");
    assert.ok(operations.every((operation) => operation.operation_type === "signal_extraction"));
    // Evidence is immutable throughout.
    assert.equal((await f.first<{ n: number }>("SELECT COUNT(*) AS n FROM ci_evidence"))?.n, 5);
  } finally {
    await f.mf.dispose();
  }
});

test("a rejected signal needs a reason, an incomplete decision list is refused, and rejecting is recorded", async () => {
  const f = await open();
  try {
    const page = await addPage(f, "p1", "/pricing", PRICE);
    const store = f.ci.signals;
    const outcome = await runSignalExtraction("acme", { store, getCompany: (id) => f.ci.getCompany(id), router: routerReturning({ signalCandidates: [candidate()] }), evidence: [page], now: () => now, id: f.id });
    const [item] = await store.listProposedSignalsForSet("acme", outcome.operationId);
    const review = (decisions: unknown) => reviewSignalCandidates(store, { companyId: "acme", setId: outcome.operationId, decisions, now: () => now, id: f.id });
    await assert.rejects(review([]), /every pending signal/);
    await assert.rejects(review([{ itemId: item!.id, decision: "reject" }]), /rejection reason/i);
    await review([{ itemId: item!.id, decision: "reject", reasonCode: "irrelevant" }]);
    assert.equal((await store.listSignals({ companyId: "acme" })).length, 0);
    const [record] = await store.listFeedbackEvents();
    assert.equal(record!.decision, "reject");
    assert.equal(record!.reason, "irrelevant");
    assert.equal(record!.pattern.claimType, 1);
    assert.equal(record!.pattern.host, "acme.com");
    assert.equal(record!.pattern.providerId, "provider-a");
    assert.ok(await f.ci.getEvidenceProcessedAt("p1"), "a page that was read is read, so a rejection does not bring it back tomorrow");
  } finally {
    await f.mf.dispose();
  }
});

test("signal listing scopes companies before applying its limit", async () => {
  const f = await open();
  try {
    await f.run(`INSERT INTO ci_companies (id, name, slug) VALUES ('bolt', 'Bolt', 'bolt')`);
    await f.run(`INSERT INTO ci_companies (id, name, slug) VALUES ('cirrus', 'Cirrus', 'cirrus')`);
    const statements = Array.from({ length: 100 }, (_, index) => f.db.prepare(`
      INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at)
      VALUES (?, 'acme', 'Outside signal', 'outside signal', 1, 1, 'accepted', ?)
    `).bind(`outside-${index}`, now.toISOString()));
    statements.push(
      f.db.prepare(`
        INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at)
        VALUES ('bolt-signal', 'bolt', 'Bolt signal', 'bolt signal', 1, 1, 'accepted', ?)
      `).bind(now.toISOString()),
      f.db.prepare(`
        INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at)
        VALUES ('cirrus-signal', 'cirrus', 'Cirrus signal', 'cirrus signal', 1, 1, 'accepted', ?)
      `).bind(now.toISOString()),
    );
    await f.db.batch(statements);

    const scoped = await f.ci.signals.listSignals({ companyIds: ["bolt", "cirrus"], limit: 2 });
    same(scoped.map((signal) => signal.companyId).sort(), ["bolt", "cirrus"]);
    same(await f.ci.signals.listSignals({ companyIds: [], limit: 100 }), []);
  } finally {
    await f.mf.dispose();
  }
});

// --- Stage correction history ------------------------------------------------------------

test("a stage correction changes the stage and writes feedback; evidence, prior and AI result are untouched", async () => {
  const f = await open();
  try {
    await addPage(f, "p1", "/pricing", PRICE, "Pricing");
    const before = await f.first<Record<string, unknown>>("SELECT * FROM ci_evidence WHERE id = 'p1'");
    await recordEvidenceStage(f.ci.signals, { evidenceId: "p1", url: "https://acme.com/pricing", title: "Pricing", ai: { slug: "supplier_selection", confidence: 80, excerpt: PRICE }, id: f.id, now: () => now });
    const view = await f.ci.signals.getEvidenceStageView("p1");
    assert.equal(view?.priorSlug, "purchase_onboarding");
    assert.equal(view?.priorRule, "SP-03");
    assert.equal(view?.aiSlug, "supplier_selection");
    assert.equal(view?.agreement, "disagree");
    assert.equal(view?.currentSlug, "supplier_selection");
    assert.equal(view?.currentConfidence, 0.55, "disagreement lowered the AI confidence by the fixed penalty");

    const CompetitiveIntelligenceService = loadCiService();
    const service = new CompetitiveIntelligenceService({ repository: f.ci, now: () => now, id: f.id });
    await service.correctEvidenceStage("p1", "adoption_use", "It is a docs-style page");
    await assert.rejects(service.correctEvidenceStage("p1", "made_up"), /controlled stages/);
    await assert.rejects(service.correctEvidenceStage("missing", "adoption_use"), /not found/);

    const after = await f.ci.signals.getEvidenceStageView("p1");
    assert.equal(after?.currentSlug, "adoption_use");
    assert.equal(after?.corrected, true);
    assert.equal(after?.priorSlug, "purchase_onboarding", "the prior is kept");
    assert.equal(after?.aiSlug, "supplier_selection", "the AI result is kept");
    same(await f.first("SELECT * FROM ci_evidence WHERE id = 'p1'"), JSON.parse(JSON.stringify(before)), "evidence is immutable");
    const [record] = await f.ci.listFeedback("evidence_stage", "p1");
    assert.equal(record!.decision, "correct");
    assert.equal(record!.reason, "It is a docs-style page");
    const policyVersions = record!.policyVersions as Record<string, string>;
    assert.equal(policyVersions.stagePolicy, CI_STAGE_POLICY_VERSION);
    assert.equal(policyVersions.ranking, CI_RANKING_POLICY_VERSION);
    const pattern = record!.pattern as Record<string, unknown>;
    assert.equal(pattern.priorRule, "SP-03");
    assert.equal(pattern.fromStage, "supplier_selection");
    assert.equal(pattern.stage, "adoption_use");
    assert.equal(pattern.host, "acme.com");

    // A pipeline re-run never overwrites a person's correction, but still refreshes prior and AI.
    await recordEvidenceStage(f.ci.signals, { evidenceId: "p1", url: "https://acme.com/pricing", title: "Pricing", ai: { slug: "purchase_onboarding", confidence: 90, excerpt: PRICE }, id: f.id, now: () => now });
    const rerun = await f.ci.signals.getEvidenceStageView("p1");
    assert.equal(rerun?.currentSlug, "adoption_use");
    assert.equal(rerun?.aiSlug, "purchase_onboarding");
    // A topic correction leaves the stage alone, and the stage never shows up as a topic label.
    await service.correctEvidenceClassifications("p1", ["pricing"]);
    assert.equal((await f.ci.signals.getEvidenceStageView("p1"))?.currentSlug, "adoption_use");
    same((await f.ci.getEvidence("p1"))?.categories, ["Pricing"]);
    // Clearing the stage is also a correction.
    await service.correctEvidenceStage("p1", null);
    assert.equal((await f.ci.signals.getEvidenceStageView("p1"))?.currentSlug, null);
  } finally {
    await f.mf.dispose();
  }
});

// --- Ranking policy pinning ---------------------------------------------------------------

test("occurrence count is a bounded evidence-quality component under 1.1.0 and 1.0.0 stays reproducible", () => {
  const input = { strategicImportance: 70, relevance: 70, confidence: 70, evidenceQuality: 60, novelty: 50, retrievedAt: "2026-09-29T12:00:00.000Z", feedback: 50 };
  assert.equal(CI_RANKING_POLICY_VERSION, "1.1.0");
  const single = rankInsight({ ...input, occurrenceCount: 1 }, now);
  const five = rankInsight({ ...input, occurrenceCount: 5 }, now);
  const huge = rankInsight({ ...input, occurrenceCount: 500 }, now);
  assert.equal(single.policyVersion, "1.1.0");
  assert.equal(single.evidenceQuality, 60, "one page adds nothing");
  assert.equal(five.evidenceQuality, 60 + occurrenceQualityBonus(5));
  assert.equal(huge.evidenceQuality, 60 + CI_OCCURRENCE_QUALITY_CAP, "the effect is bounded");
  assert.ok(five.finalScore >= single.finalScore);
  const pinned = rankInsight({ ...input, occurrenceCount: 500 }, now, { policyVersion: "1.0.0" });
  assert.equal(pinned.policyVersion, "1.0.0");
  assert.equal(pinned.evidenceQuality, 60, "policy 1.0.0 ignores occurrences, so a stored score reproduces");
  same(pinned, { ...rankInsight({ ...input }, now, { policyVersion: "1.0.0" }) });
  assert.equal(rankInsight({ ...input, evidenceQuality: 98, occurrenceCount: 9 }, now).evidenceQuality, 100, "scores stay clamped");
});

test("stored insights keep the ranking policy version they were created under", async () => {
  const f = await open();
  try {
    await addPage(f, "p1", "/pricing", PRICE);
    await f.run(`INSERT INTO ci_analyses (id, company_id, evidence_id, status, instruction_version, schema_version, analysis_version, generated_at)
      VALUES ('a1', 'acme', 'p1', 'completed', '1', '1', '1', '2026-09-01T00:00:00.000Z')`);
    await f.run(`INSERT INTO ci_insights (id, company_id, analysis_id, title, summary, strategic_importance, relevance, confidence, novelty, recency, evidence_quality, final_score, ranking_policy_version, rationale, generated_at)
      VALUES ('old', 'acme', 'a1', 'Old insight', 'Summary', 70, 70, 70, 70, 70, 60, 68, '1.0.0', 'r', '2026-09-01T00:00:00.000Z')`);
    await addPage(f, "p2", "/pricing/2", PRICE);
    const store = f.ci.signals;
    await f.run(`INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at) VALUES ('s1', 'acme', 'Acme pricing starts at $49 per seat.', 'acme pricing starts at 49 per seat', 1, 90, 'accepted', ?)`, now.toISOString());
    for (const pageId of ["p1", "p2"]) {
      await f.run("INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, created_at) VALUES ('s1', ?, ?, ?, ?)", pageId, `${pageId}:span-001`, PRICE, now.toISOString());
    }
    assert.equal(await store.maxSignalOccurrencesForEvidence("p1"), 2);
    assert.equal(await store.maxSignalOccurrencesForEvidence("never"), 1);
    const stored = await f.ci.getInsight("old");
    assert.equal(stored?.rankingPolicyVersion, "1.0.0", "nothing re-ranks history");
    assert.equal(stored?.finalScore, 68);
  } finally {
    await f.mf.dispose();
  }
});

// --- Aggregation ----------------------------------------------------------------------------

test("the aggregation report proposes policy changes and changes nothing", async () => {
  const f = await open();
  try {
    await addPage(f, "p1", "/pricing", PRICE);
    const sink = f.ci;
    const correct = (n: number, stage: string, priorSlug = "purchase_onboarding") => recordDecision(sink, {
      entityType: "evidence_stage", entityId: `e${n}`, decision: "correct",
      policyVersions: { stagePolicy: CI_STAGE_POLICY_VERSION },
      pattern: { sourceClass: "corporate_website", host: "acme.com", stage, priorRule: "SP-03", priorSlug, aiSlug: null },
    }, { id: f.id, now: () => now });
    for (let n = 1; n <= 4; n += 1) await correct(n, "adoption_use");
    await correct(5, "purchase_onboarding"); // the person confirmed the prior's stage
    for (let n = 1; n <= 5; n += 1) {
      await recordDecision(sink, {
        entityType: "signal", entityId: `sig${n}`, decision: "reject", reason: "insignificant",
        pattern: { sourceClass: "review_site", host: "g2.com", claimType: 3, providerId: "provider-a", modelId: "model-a" },
      }, { id: f.id, now: () => now });
    }
    const tables = ["ci_feedback", "ci_signals", "ci_signal_evidence", "ci_evidence_stage", "ci_evidence_classifications", "ci_evidence", "ci_insights", "ci_taxonomy_terms", "ci_sources", "ci_operations"];
    const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, JSON.stringify(await f.all(`SELECT * FROM ${table} ORDER BY 1, 2`))])));
    const before = await snapshot();
    const records = await f.ci.signals.listFeedbackEvents();
    const report = aggregateFeedback(records, { now });
    const markdown = renderFeedbackReportMarkdown(report);
    same(await snapshot(), before, "the report reads and writes nothing");
    assert.equal(report.appliedAnything, false);
    assert.equal(report.totalDecisions, 10);
    const rule = report.proposals.find((proposal) => proposal.id === "stage-rule-SP-03");
    assert.ok(rule, "a stage rule overruled in 4 of 5 corrections is proposed for change");
    assert.equal(rule.evidence.matching, 4);
    assert.equal(rule.evidence.total, 5);
    assert.match(rule.title, /wrong in 4 of 5 corrections/);
    assert.ok(report.proposals.some((proposal) => proposal.kind === "signal_confidence" && /claim type 3|claimtype 3|Claim type 3/i.test(proposal.title)));
    assert.ok(report.proposals.some((proposal) => proposal.kind === "provider_model"));
    assert.deepEqual(report.dimensions.sourceClass.map((row) => row.key).sort(), ["corporate_website", "review_site"]);
    assert.equal(report.dimensions.stage.find((row) => row.key === "adoption_use")?.total, 4);
    assert.deepEqual(report.policyVersions.stagePolicy, [CI_STAGE_POLICY_VERSION]);
    assert.match(markdown, /This report proposes; it changes nothing/);
    assert.match(markdown, /Stage prior SP-03 was wrong in 4 of 5 corrections/);
    // Too little feedback proposes nothing and says why.
    const sparse = renderFeedbackReportMarkdown(aggregateFeedback(records.slice(0, 2), { now }));
    assert.match(sparse, /No pattern crosses the proposal thresholds/);
    assert.match(renderFeedbackReportMarkdown(aggregateFeedback([], { now })), /No feedback decisions have been recorded yet/);
  } finally {
    await f.mf.dispose();
  }
});

// --- No model ---------------------------------------------------------------------------------

test("with no eligible model the stage prior still classifies and signal extraction records an honest unresolved", async () => {
  const f = await open();
  try {
    const page = await addPage(f, "docs1", "/docs/getting-started", "Install the CLI and run acme init to get started.", "Getting started");
    const { processEvidence } = loadServerModule<typeof import("../lib/competitive-intelligence/analysis")>(
      "lib/competitive-intelligence/analysis.ts", { "./repository": {}, "../ai-routing/service": {} },
    );
    const result = await processEvidence("docs1", {
      repository: f.ci,
      router: { execute: async () => ({ status: "unresolved", taskId: "t1", unresolvedReason: "No eligible model", failureCode: "NO_ELIGIBLE_MODEL", attempts: [], routing: { policyVersion: "policy-1" } }) } as never,
      now: () => now,
      id: f.id,
    });
    assert.equal(result.status, "unresolved");
    const view = await f.ci.signals.getEvidenceStageView("docs1");
    assert.equal(view?.priorSlug, "adoption_use");
    assert.equal(view?.aiSlug, null);
    assert.equal(view?.currentSlug, "adoption_use", "the prior classified the stage without a model");
    assert.equal(view?.agreement, "prior_only");

    const none = await runSignalExtraction("acme", { store: f.ci.signals, getCompany: (id) => f.ci.getCompany(id), router: null, evidence: [page], now: () => now, id: f.id });
    assert.equal(none.status, "unresolved");
    const operation = await f.first<{ state: string; safeErrorCode: string; message: string; operationType: string }>(
      "SELECT state, safe_error_code AS safeErrorCode, message, operation_type AS operationType FROM ci_operations WHERE id = ?", none.operationId);
    assert.equal(operation?.operationType, "signal_extraction");
    assert.equal(operation?.state, "unresolved");
    assert.equal(operation?.safeErrorCode, "SIGNAL_MODEL_UNAVAILABLE");
    assert.match(operation?.message ?? "", /No eligible AI model/);
    assert.equal((await f.first<{ n: number }>("SELECT COUNT(*) AS n FROM ci_signals"))?.n, 0);

    // A model that fails is also recorded, not hidden.
    const failing = await runSignalExtraction("acme", {
      store: f.ci.signals, getCompany: (id) => f.ci.getCompany(id), evidence: [page], now: () => now, id: f.id,
      router: { execute: async () => ({ status: "unresolved", taskId: "t2", unresolvedReason: "Provider timed out", failureCode: "PROVIDER_TIMEOUT", attempts: [{}], routing: { policyVersion: "p" } }) } as never,
    });
    assert.equal(failing.status, "unresolved");
    assert.equal((await f.first<{ safeErrorCode: string }>("SELECT safe_error_code AS safeErrorCode FROM ci_operations WHERE id = ?", failing.operationId))?.safeErrorCode, "PROVIDER_TIMEOUT");

    // Nothing to extract from is explained too.
    await f.run("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json) VALUES ('bare', 'Bare', 'bare', 'competitor', 'https://bare.example/', '[]', '[]')");
    const empty = await runSignalExtraction("bare", { store: f.ci.signals, getCompany: (id) => f.ci.getCompany(id), router: routerReturning({ signalCandidates: [] }), now: () => now, id: f.id });
    assert.equal(empty.status, "unresolved");
    assert.equal((await f.first<{ safeErrorCode: string }>("SELECT safe_error_code AS safeErrorCode FROM ci_operations WHERE id = ?", empty.operationId))?.safeErrorCode, "NO_EVIDENCE");
  } finally {
    await f.mf.dispose();
  }
});

// --- Scan integration: one task, two output arrays -----------------------------------------------

test("a company scan extracts signals in the same task as knowledge and records the operation", async () => {
  const f = await open();
  try {
    const page = await addPage(f, "p1", "/pricing", PRICE);
    await f.run(`INSERT INTO ci_company_profile_scan_runs (id, company_id, trigger, status, company_updated_at, instruction_version, schema_version, scan_version, started_at)
      VALUES ('scan-1', 'acme', 'initial', 'analyzing', ?, '1', '1', '1', ?)`, now.toISOString(), now.toISOString());
    const company = (await f.ci.getCompany("acme"))!;
    const updates: Array<Record<string, unknown>> = [];
    const repository = {
      signals: f.ci.signals,
      async updateCompanyProfileScanRun(_id: string, update: Record<string, unknown>) { updates.push(update); },
      async insertCompanyFieldSuggestions() {},
      async insertCompanyKnowledgeCandidates() {},
      async listCompanyKnowledgeItems() { return []; },
    };
    const requests: Array<Record<string, unknown>> = [];
    const router = {
      async execute(request: Record<string, unknown>) {
        requests.push(request);
        const output = request.taskId && String(request.taskId).endsWith("-knowledge")
          ? { knowledgeCandidates: [], signalCandidates: [candidate({ relations: [{ relationType: "taxonomy_term", value: "pricing" }] })] }
          : { suggestions: [] };
        return { status: "completed", taskId: String(request.taskId), output, attempts: [{}], routing: { policyVersion: "p" }, selectedProviderId: "provider-a", selectedModelId: "model-a", usage: { latencyMs: 1 } };
      },
    };
    let n = 0;
    const result = await analyzeCompanyProfileEvidence({
      company, scanId: "scan-1", evidenceDocuments: [page], repository: repository as never, router: router as never,
      now: () => now, id: () => `task-${++n}`,
    });
    assert.equal(result.status, "completed", "no profile or knowledge items, so the scan itself needs no review");
    assert.equal(requests.length, 2, "profile fields, then one task for knowledge and signals");
    const knowledge = requests[1]!;
    const properties = (knowledge.outputSchema as { properties: Record<string, unknown>; required: string[] });
    assert.deepEqual(Object.keys(properties.properties).sort(), ["knowledgeCandidates", "signalCandidates"], "two output arrays in one task");
    assert.ok(properties.required.includes("signalCandidates"));
    const input = knowledge.input as { acceptedSignals: unknown[]; buyingStages: string[]; taxonomy: string[] };
    assert.deepEqual(input.acceptedSignals, []);
    assert.equal(input.buyingStages.length, 8);
    assert.match(String(knowledge.instructions), /signalCandidates/);
    const operation = await f.first<{ state: string; scanId: string; operationType: string }>(
      "SELECT state, scan_id AS scanId, operation_type AS operationType FROM ci_operations WHERE operation_type = 'signal_extraction'");
    assert.equal(operation?.state, "awaiting_review");
    assert.equal(operation?.scanId, "scan-1");
    const sets = await f.ci.signals.listSignalCandidateSets("acme");
    assert.equal(sets.length, 1);
    assert.equal(sets[0]!.items[0]!.evidenceReferences[0]!.excerpt, PRICE);
    assert.equal(sets[0]!.items[0]!.relations[0]!.value, "pricing");
    assert.equal((await f.first<{ scanId: string }>("SELECT scan_id AS scanId FROM ci_signals"))?.scanId, "scan-1");
  } finally {
    await f.mf.dispose();
  }
});

test("when the scan task cannot complete, the signal operation records why instead of disappearing", async () => {
  const f = await open();
  try {
    const page = await addPage(f, "p1", "/pricing", PRICE);
    await f.run(`INSERT INTO ci_company_profile_scan_runs (id, company_id, trigger, status, company_updated_at, instruction_version, schema_version, scan_version, started_at)
      VALUES ('scan-1', 'acme', 'initial', 'analyzing', ?, '1', '1', '1', ?)`, now.toISOString(), now.toISOString());
    const repository = {
      signals: f.ci.signals,
      async updateCompanyProfileScanRun() {},
      async insertCompanyFieldSuggestions() {},
      async listCompanyKnowledgeItems() { return []; },
    };
    await analyzeCompanyProfileEvidence({
      company: (await f.ci.getCompany("acme"))!, scanId: "scan-1", evidenceDocuments: [page], repository: repository as never,
      router: { execute: async (request: Record<string, unknown>) => ({ status: "unresolved", taskId: String(request.taskId), attempts: [{}], routing: { policyVersion: "p" }, failureCode: "PROVIDER_TIMEOUT", unresolvedReason: "Timed out", usage: { latencyMs: 1 } }) } as never,
      now: () => now, id: f.id,
    });
    const operation = await f.first<{ state: string; safeErrorCode: string }>("SELECT state, safe_error_code AS safeErrorCode FROM ci_operations WHERE operation_type = 'signal_extraction'");
    assert.equal(operation?.state, "unresolved");
    assert.equal(operation?.safeErrorCode, "PROVIDER_TIMEOUT");
  } finally {
    await f.mf.dispose();
  }
});

// --- Readiness declarations ----------------------------------------------------------------------

test("Trends and axis candidates declare their signal and claim-type prerequisites", () => {
  const events = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `e${index}` }));
  const trends = TRENDS_READINESS.assess({ evidence: [], acceptedEvents: events(2), now });
  assert.equal(trends.status, "insufficient");
  assert.match(trends.missing[0]!, /at least 3 accepted events/);
  assert.equal(TRENDS_READINESS.assess({ evidence: [], acceptedEvents: events(3), acceptedSignals: [], now }).status, "ready", "signals enrich a trend but never block it");
  assert.equal(TRENDS_READINESS.assess({ evidence: [], acceptedEvents: events(3), acceptedSignals: [{ id: "s" }], now }).counts.acceptedSignals, 1);

  const signal = (n: number, companyId: string, claimType: 1 | 2 | 3 | 4) => ({ id: `s${n}`, companyId, claimType });
  const thin = AXIS_CANDIDATE_READINESS.assess({ evidence: [], acceptedSignals: [signal(1, "a", 2), signal(2, "a", 2), signal(3, "b", 2)], now });
  assert.equal(thin.status, "insufficient");
  assert.equal(thin.counts.signalCompanies, 2);
  assert.equal(thin.missing.length, 1);
  assert.match(thin.missing[0]!, /at least 3 companies/);
  const ready = AXIS_CANDIDATE_READINESS.assess({ evidence: [], acceptedSignals: [signal(1, "a", 2), signal(2, "b", 2), signal(3, "c", 2)], now });
  assert.equal(ready.status, "ready");
});

test("timeline layers date a signal by its earliest evidence and stages by evidence date", async () => {
  const f = await open();
  try {
    await addPage(f, "t1", "/a", PRICE, "A");
    await f.run(`INSERT INTO ci_evidence (id, company_id, original_url, canonical_url, title, published_at, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES ('t2', 'acme', 'https://acme.com/b', 'https://acme.com/b', 'B', '2026-07-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z', 'c', 'c', 't2-o', 't2-n')`);
    await f.run(`INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at) VALUES ('sg', 'acme', 'Claim', 'claim', 1, 50, 'accepted', ?)`, now.toISOString());
    await f.run(`INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at) VALUES ('sp', 'acme', 'Pending', 'pending', 1, 50, 'proposed', ?)`, now.toISOString());
    for (const id of ["t1", "t2"]) {
      await f.run(`INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, is_occurrence, created_at) VALUES ('sg', ?, 's1', 'x', 0, ?)`, id, now.toISOString());
    }
    await f.run(`INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, is_occurrence, created_at) VALUES ('sp', 't1', 's1', 'x', 0, ?)`, now.toISOString());
    await f.run(`INSERT INTO ci_evidence_classifications (id, evidence_id, term_id, classification_source, confidence, created_at)
      SELECT 'cl-t2', 't2', id, 'deterministic', 0.8, ? FROM ci_taxonomy_terms WHERE dimension = 'buying_stage' AND slug = 'supplier_selection'`, now.toISOString());
    const layers = await f.ci.signals.listTimelineLayers(["acme"]);
    assert.equal(layers.signals.length, 1, "proposed signals are not layered");
    assert.equal(layers.signals[0]!.date, "2026-07-01T00:00:00.000Z");
    assert.equal(layers.signals[0]!.occurrenceCount, 2);
    same(layers.stageItems, [{ evidenceId: "t2", companyId: "acme", date: "2026-07-01T00:00:00.000Z", stage: "supplier_selection" }]);
    same(await f.ci.signals.listTimelineLayers([]), { signals: [], stageItems: [] });
  } finally {
    await f.mf.dispose();
  }
});

test("the unattended run reads only pages no run has read, and marks every page it read", async () => {
  const f = await open();
  try {
    await addPage(f, "p1", "/pricing", PRICE, "Pricing");
    const store = f.ci.signals;
    const seen: string[][] = [];
    const run = () => runSignalExtraction("acme", {
      store, getCompany: (id) => f.ci.getCompany(id), router: routerReturning({ signalCandidates: [] }), onlyUnprocessed: true, now: () => now, id: f.id,
    });
    assert.ok((await store.listSignalEvidence("acme", 8, { onlyUnprocessed: true })).map((doc) => doc.id).includes("p1"));
    await run();
    seen.push((await store.listSignalEvidence("acme", 8, { onlyUnprocessed: true })).map((doc) => doc.id));
    same(seen[0], [], "an unchanged page is not read twice");
    const again = await run();
    assert.equal(again.status, "unresolved", "nothing new, so no model call");
    await addPage(f, "p2", "/pricing-new", `${PRICE} Now with a Team tier.`, "Pricing v2");
    same((await store.listSignalEvidence("acme", 8, { onlyUnprocessed: true })).map((doc) => doc.id), ["p2"]);
  } finally {
    await f.mf.dispose();
  }
});

// --- Clean run: only material changes reach review ---------------------------------------

const LUCANET_OLD = "Lucanet's website presents strengths including combining consolidation, planning, ESG, tax, and treasury in one platform.";
const LUCANET_NEW = "Lucanet combines consolidation, planning, ESG, tax, and treasury capabilities in one platform.";

test("a rewording of a candidate already waiting in another set is folded into it, not queued again", () => {
  const context: SignalContext = { ...baseContext, pendingSignals: [{ id: "sig-waiting", statement: LUCANET_OLD, normalizedStatement: normalizeSignalStatement(LUCANET_OLD) }] };
  const reworded = validate([candidate({ statement: LUCANET_NEW })], context);
  assert.equal(reworded.candidates.length, 0);
  assert.equal(reworded.autoLinked[0]?.signalId, "sig-waiting");
  assert.equal(reworded.autoLinked[0]?.pending, true);
  const added = validate([candidate({ statement: `${LUCANET_NEW} Available in Germany from 2027.` })], context);
  assert.equal(added.candidates.length, 1, "a new country and date still reach a person");
});

test("two cosmetic versions of one claim in the same run make one candidate with both pieces of evidence", () => {
  const result = validate([
    candidate({ statement: LUCANET_OLD, evidenceReferences: [signalRef("p1", "/pricing", 1)] }),
    candidate({ statement: LUCANET_NEW, evidenceReferences: [signalRef("p1", "/pricing", 2)] }),
  ]);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0]!.evidence.length, 2);
});

test("clearing the queue closes waiting candidates and their sets, teaches nothing, and keeps evidence and accepted signals", async () => {
  const f = await open();
  try {
    const page = await addPage(f, "p1", "/pricing", PRICE);
    const store = f.ci.signals;
    const deps = (router: unknown) => ({ store, getCompany: (id: string) => f.ci.getCompany(id), router: router as never, evidence: [page], now: () => now, id: f.id });
    const first = await runSignalExtraction("acme", deps(routerReturning({ signalCandidates: [candidate()] })));
    assert.equal(first.status, "awaiting_review");
    assert.equal((await store.listPendingSignalsForMatching("acme")).length, 1);

    const cleared = await clearSignalQueue(store, "acme", () => now);
    same(cleared, { cleared: 1, sets: 1 });
    assert.equal((await store.listPendingSignalsForMatching("acme")).length, 0);
    const operation = await f.first<{ state: string; stage: string }>("SELECT state, stage FROM ci_operations WHERE id = ?", first.operationId);
    same(operation, { state: "succeeded", stage: "queue_reset" });
    assert.equal((await f.first<{ n: number }>("SELECT COUNT(*) AS n FROM ci_evidence"))?.n, 1, "stored evidence is untouched");
    const corrections = await store.listSignalCorrections("acme");
    assert.equal(corrections.rejected.length, 0, "a reset is not a rejection the model should learn from");

    // A clean run reads every page again, ignoring read markers, and the same claim comes back once.
    const pageOne = await store.listSignalEvidencePage("acme", 0, 8);
    assert.equal(pageOne.total, 1);
    const again = await runSignalExtraction("acme", deps(routerReturning({ signalCandidates: [candidate()] })));
    assert.equal(again.candidateCount, 1);
  } finally { await f.mf.dispose(); }
});

test("a clean-run page advances by the rows it covered, so pages without a URL never stop or repeat a run", async () => {
  const f = await open();
  try {
    await addPage(f, "p1", "/a", "Acme sells finance software to large teams worldwide.");
    await f.run(`INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES ('nourl', 'acme', 'Report without a URL', '2026-09-02T00:00:00.000Z', 'Report text.', 'Report text.', 'nourl-o', 'nourl-n')`);
    await addPage(f, "p2", "/b", "Acme runs an academy with guides and video tutorials for customers.");
    const first = await f.ci.signals.listSignalEvidencePage("acme", 0, 2);
    assert.equal(first.total, 3);
    assert.equal(first.rows, 2, "two rows covered");
    assert.equal(first.documents.length, 1, "only the page with a URL can be read");
    const second = await f.ci.signals.listSignalEvidencePage("acme", first.rows, 2);
    assert.equal(second.rows, 1);
    assert.deepEqual(second.documents.map((item) => item.id), ["p2"]);
  } finally { await f.mf.dispose(); }
});

test("the fold step folds rewordings into accepted and waiting signals without a model, and keeps real additions", async () => {
  const f = await open();
  try {
    const page = await addPage(f, "p1", "/about", "Acme is headquartered in Ames, Iowa. Acme serves 6,700 customers. Acme serves over six thousand customers.");
    const store = f.ci.signals;
    const ref = (line: number) => ({ evidenceId: "p1", spanId: `p1:span-${String(line).padStart(3, "0")}`, excerpt: page.normalizedContent, claim: null, sourceUrl: "https://acme.com/about" });
    const make = (id: string, statement: string, confidence: number, operationId: string) => ({
      id, companyId: "acme", statement, normalizedStatement: normalizeSignalStatement(statement), claimType: 1 as const, confidence,
      rationale: "stated", stagePrior: null, stageAi: null, operationId, scanId: null, matchesSignalId: null, providerId: null, modelId: null,
      createdAt: now.toISOString(), evidence: [ref(1)], relations: [],
    });
    await f.run(`INSERT INTO ci_operations (id, operation_type, state, stage, message, created_at, company_id, initiator) VALUES ('opA', 'signal_extraction', 'awaiting_review', 'review', 'x', ?, 'acme', 'user'), ('opB', 'signal_extraction', 'awaiting_review', 'review', 'x', ?, 'acme', 'user')`, now.toISOString(), now.toISOString());
    await store.insertSignalCandidates([
      make("acc", "Acme's headquarters are in Ames, Iowa, United States.", 90, "opA"),
      make("hq", "Acme Inc. is headquartered in Ames, Iowa, United States.", 95, "opA"),
      make("cust", "Acme serves 6,700 customers across finance teams worldwide.", 90, "opA"),
      make("custB", "Acme serves 6,700 customers across finance teams worldwide today.", 80, "opB"),
    ]);
    await store.decideSignal({ id: "acc", state: "accepted", reviewedAt: now.toISOString() });
    const result = await foldSignalQueue(store, "acme", () => now);
    assert.equal(result.remaining, 1);
    assert.deepEqual(Array.from(result.folded, (item) => `${item.target}:${item.statement.slice(0, 12)}`).sort(), ["accepted:Acme Inc. is", "waiting:Acme serves "]);
    const states = await f.all<{ id: string; state: string; merged: string | null; reason: string | null }>("SELECT id, state, merged_into_id AS merged, rejection_reason AS reason FROM ci_signals ORDER BY id");
    same(states, [
      { id: "acc", state: "accepted", merged: null, reason: null },
      { id: "cust", state: "proposed", merged: null, reason: null },
      { id: "custB", state: "rejected", merged: "cust", reason: "duplicate" },
      { id: "hq", state: "rejected", merged: "acc", reason: "duplicate" },
    ]);
    const ops = await f.all<{ id: string; state: string }>("SELECT id, state FROM ci_operations ORDER BY id");
    same(ops, [{ id: "opA", state: "awaiting_review" }, { id: "opB", state: "succeeded" }]);
    assert.equal((await store.listSignalCorrections("acme")).rejected.length, 0, "folding teaches the model nothing");
  } finally { await f.mf.dispose(); }
});
