import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import { assessBriefReadiness, BRIEF_READINESS } from "../lib/competitive-intelligence/brief-readiness";
import {
  declareReadiness,
  minAcceptedEvents,
  minAcceptedSignals,
  minClaimType,
  minDistinctEvidence,
  minSourceClassEvidence,
} from "../lib/competitive-intelligence/readiness";
import { defaultGrade, effectiveGrade, explainGrade, formatGrade, parseGrade } from "../lib/competitive-intelligence/grades";
import { buildDecisionRecord, recordDecision, type CiFeedbackRecord } from "../lib/competitive-intelligence/feedback";
import { markProcessed, markProcessedStatements } from "../lib/competitive-intelligence/evidence-products";
import {
  buildDecisionList,
  companyProfileReviewQueue,
  isDecisionListComplete,
  reviewEndpoint,
} from "../lib/competitive-intelligence/profile-review-queue";
import { CI_ACTIVE_ORGANISATION_LIMITS, enforceActiveOrganisationLimit } from "../lib/competitive-intelligence/portfolio";
import { classifyDiscoverySource } from "../lib/competitive-intelligence/profile-scan";
import { CI_RANKING_POLICY_VERSION } from "../lib/competitive-intelligence/ranking";
import {
  CI_PIPELINE_VERSION,
  CI_SOURCE_CLASSES,
  type CiCompanyProfileScan,
  type CiEventCandidateSet,
  type CiProfileProposalRun,
  type CiSignalCandidateSet,
  type CiSource,
} from "../lib/competitive-intelligence/types";

const now = new Date("2026-08-31T12:00:00.000Z");
const same = (actual: unknown, expected: unknown, message?: string) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message ?? "values must match");

// --- Readiness -------------------------------------------------------------

test("the brief gate is one readiness declaration and reports exactly what Phase 0 reported", () => {
  assert.equal(BRIEF_READINESS.requirements.length, 4);
  const sparse = assessBriefReadiness(
    [{ normalizedHash: "one", publishedAt: null, retrievedAt: "2025-01-01T00:00:00.000Z" }],
    [],
    now,
  );
  same(sparse, {
    status: "insufficient",
    distinctEvidenceCount: 1,
    recentEvidenceCount: 0,
    officialEvidenceCount: 0,
    insightCount: 0,
    missing: [
      "At least 2 distinct evidence records are required; 1 is available.",
      "At least one evidence record retrieved or published in the last 90 days is required.",
      "At least one completed evidence-backed insight is required.",
    ],
  });
  const evidence = [
    { normalizedHash: "a", publishedAt: null, retrievedAt: "2026-08-01T00:00:00.000Z", isOfficialSource: false },
    { normalizedHash: "a", publishedAt: "2026-08-02T00:00:00.000Z", retrievedAt: "2026-08-02T00:00:00.000Z", isOfficialSource: false },
    { normalizedHash: "b", publishedAt: null, retrievedAt: "2026-08-15T00:00:00.000Z", isOfficialSource: true },
  ];
  const ready = assessBriefReadiness(evidence, [{ id: "i1" }], now, "industry_governance");
  same(ready, {
    status: "ready", distinctEvidenceCount: 2, recentEvidenceCount: 3, officialEvidenceCount: 1, insightCount: 1, missing: [],
  });
  const governance = assessBriefReadiness(evidence.map((item) => ({ ...item, isOfficialSource: false })), [{ id: "i1" }], now, "industry_governance");
  assert.equal(governance.status, "insufficient");
  same(governance.missing, [
    "At least one evidence record flagged as an official source (regulator, standards body, or similar) is required for an industry-governance brief.",
  ]);
  // The official count is always reported, even when the requirement does not apply.
  assert.equal(assessBriefReadiness(evidence, [{ id: "i1" }], now, "competitor").officialEvidenceCount, 1);
});

test("readiness declarations compose source-class, claim-type, event and signal requirements with one gap format", () => {
  const howItWorks = declareReadiness({
    name: "how-it-works",
    requirements: [
      minSourceClassEvidence(["product_documentation", "support_site"], 2),
      minClaimType(1, 1),
      minAcceptedEvents(1, { when: () => false }),
      minAcceptedSignals(3),
    ],
  });
  const verdict = howItWorks.assess({
    now,
    evidence: [
      { normalizedHash: "docs-1", publishedAt: null, retrievedAt: "2026-08-01T00:00:00.000Z", sourceClass: "product_documentation", claimType: 1 },
      { normalizedHash: "docs-1", publishedAt: null, retrievedAt: "2026-08-02T00:00:00.000Z", sourceClass: "support_site", claimType: 1 },
      { normalizedHash: "blog", publishedAt: null, retrievedAt: "2026-08-03T00:00:00.000Z", sourceClass: "blog", claimType: 2 },
    ],
    acceptedSignals: [{ id: "s1", claimType: 2 }],
  });
  assert.equal(verdict.status, "insufficient");
  same(verdict.counts, { "sourceClass:product_documentation|support_site": 1, "claimType:1": 2, acceptedEvents: 0, acceptedSignals: 1 });
  same(verdict.missing, [
    "At least 2 distinct evidence records from product documentation or support site are required; 1 is available.",
    "At least 3 accepted signals are required; 1 is available.",
  ]);
  const trivial = declareReadiness({ name: "snapshot", requirements: [] }).assess({ now, evidence: [] });
  same(trivial, { status: "ready", missing: [], counts: {} });
  assert.equal(declareReadiness({ name: "x", requirements: [minDistinctEvidence(1)] }).assess({ now, evidence: [] }).missing[0],
    "At least one distinct evidence record is required; 0 are available.");
});

// --- Grades ----------------------------------------------------------------

test("every source class has a deterministic two-axis default; official sources are A records", () => {
  for (const sourceClass of CI_SOURCE_CLASSES) {
    const grade = defaultGrade(sourceClass);
    assert.match(formatGrade(grade), /^[A-E][1-4]$/, sourceClass);
  }
  assert.equal(formatGrade(defaultGrade("corporate_website")), "C2");
  assert.equal(formatGrade(defaultGrade("product_documentation")), "C1");
  assert.equal(formatGrade(defaultGrade("support_site")), "C1");
  assert.equal(formatGrade(defaultGrade("review_site")), "B3");
  assert.equal(formatGrade(defaultGrade("business_database")), "B1");
  assert.equal(formatGrade(defaultGrade("corporate_website", { isOfficialSource: true })), "A1");
  assert.equal(parseGrade("c2")?.reliability, "C");
  assert.equal(parseGrade("F1"), null);
  assert.equal(parseGrade("C5"), null);
  assert.match(explainGrade({ reliability: "C", claimType: 2 }), /Company-owned media, self-description\. Tells you what they promise/);
});

test("the effective grade prefers a manual override, then the recorded default, then the class default", () => {
  const base = { sourceType: "website", url: "https://example.com/docs/api", isOfficialSource: false };
  same(effectiveGrade(base), { grade: { reliability: "C", claimType: 1 }, code: "C1", origin: "default", sourceClass: "product_documentation", defaultGrade: { reliability: "C", claimType: 1 } });
  assert.equal(effectiveGrade({ ...base, reliabilityGrade: "C2" }).origin, "recorded");
  assert.equal(effectiveGrade({ ...base, reliabilityGrade: "C2", gradeOverride: "B1" }).code, "B1");
  assert.equal(effectiveGrade({ ...base, gradeOverride: "nonsense" }).origin, "default", "an invalid override is ignored");
  assert.equal(effectiveGrade({ sourceType: "newsroom", url: "https://example.com/", isOfficialSource: false }).sourceClass, "newsroom");
  assert.equal(effectiveGrade({ sourceType: "website", url: "not a url", isOfficialSource: true }).code, "A1");
});

// --- Feedback --------------------------------------------------------------

test("structured decisions carry the policy versions in force and a compact pattern", () => {
  const record = buildDecisionRecord(
    { entityType: "source", entityId: "s1", decision: "grade_override", reason: "  analyst report  ", pattern: { sourceClass: "blog", host: null, claimType: 2 } },
    { id: "f1", createdAt: "2026-08-31T12:00:00.000Z" },
  );
  assert.equal(record.outcome, "overridden");
  assert.equal(record.reason, "analyst report");
  assert.equal(record.comment, "analyst report");
  assert.equal(record.policyVersions.ranking, CI_RANKING_POLICY_VERSION);
  assert.equal(record.policyVersions.pipeline, CI_PIPELINE_VERSION);
  same(record.pattern, { sourceClass: "blog", claimType: 2 });
  assert.throws(() => buildDecisionRecord({ entityType: "x", entityId: "y", decision: "maybe" as never }, { id: "f", createdAt: "t" }), /Unknown feedback decision/);
});

test("recordDecision writes through the repository's feedback sink", async () => {
  const written: CiFeedbackRecord[] = [];
  const record = await recordDecision(
    { addFeedback: async (row) => { written.push(row); } },
    { entityType: "signal", entityId: "sig", decision: "reject", reason: "duplicate", policyVersions: { extractionSchema: "ci_signals_v1" } },
    { id: () => "feedback-1", now: () => now },
  );
  assert.equal(written.length, 1);
  assert.equal(written[0], record);
  assert.equal(record.id, "feedback-1");
  assert.equal(record.outcome, "rejected");
  assert.equal(record.policyVersions.extractionSchema, "ci_signals_v1");
  assert.equal(record.createdAt, now.toISOString());
});

// --- Review queue ----------------------------------------------------------

const version = "2026-09-17T08:00:00.000Z";
const reference = { evidenceId: "evidence", excerpt: "quoted", claim: "claim", sourceUrl: "https://example.com/" };
const scan: CiCompanyProfileScan = {
  id: "scan", companyId: "company", trigger: "manual", status: "pending_review",
  companyUpdatedAt: version, taskId: null, feedbackToken: null, providerId: null,
  modelId: null, policyVersion: null, instructionVersion: "1", schemaVersion: "1",
  scanVersion: "1", safeErrorCode: null, unresolvedReason: null, reviewOutcome: null,
  startedAt: version, completedAt: version, evidence: [],
  suggestions: [{
    id: "field", companyId: "company", scanId: "scan", proposalRunId: null,
    fieldName: "notes", operation: "replace", suggestedValue: "New context",
    confidence: 90, rationale: "Sourced", evidenceReferences: [], status: "pending",
    rejectionReason: null, reviewedAt: null, appliedAt: null, createdAt: version,
  }],
  knowledgeCandidates: [],
};
const proposal: CiProfileProposalRun = {
  id: "proposal", operationId: "operation", companyId: "company", evidenceId: "evidence",
  annotationId: null, userContext: null, companyUpdatedAt: version, version: 1,
  status: "pending_review", taskId: null, feedbackToken: null, providerId: null,
  modelId: null, policyVersion: null, instructionVersion: "1", schemaVersion: "1",
  safeErrorCode: null, unresolvedReason: null, reviewOutcome: null, createdAt: version,
  completedAt: version, suggestions: [{ ...scan.suggestions[0], scanId: null, proposalRunId: "proposal" }],
};
const events: CiEventCandidateSet = {
  id: "events", companyId: "company", operationId: "op-e", status: "pending_review", createdAt: version,
  items: [
    { id: "e1", companyId: "company", status: "proposed", confidence: 85, rationale: "Dated in the release note", evidenceReferences: [reference], createdAt: version, eventDate: "2026-09-01", datePrecision: "day", eventType: "release", description: "Shipped v4", context: null },
    { id: "e2", companyId: "company", status: "accepted", confidence: 85, rationale: "", evidenceReferences: [reference], createdAt: version, eventDate: "2026-09-01", datePrecision: "month", eventType: "partnership", description: "Partnered", context: null },
  ],
};
const signals: CiSignalCandidateSet = {
  id: "signals", companyId: "company", operationId: "op-s", status: "pending_review", createdAt: version,
  items: [
    { id: "s1", companyId: "company", status: "proposed", confidence: 70, rationale: "", evidenceReferences: [reference], createdAt: version, statement: "Targets CFOs in mid-market", claimType: 2, relations: [{ relationType: "role", value: "CFO" }] },
    { id: "s2", companyId: "company", status: "proposed", confidence: 60, rationale: "", evidenceReferences: [reference], createdAt: version, statement: "Pricing starts at 99", claimType: 1, relations: [], matchesSignalId: "existing" },
  ],
};

test("the review queue carries scan, proposal, event and signal groups with one pending count rule", () => {
  const queue = companyProfileReviewQueue([scan], [proposal], {}, {
    events: [events, { ...events, id: "done", status: "completed" }, { ...events, id: "empty", items: [] }],
    signals: [signals],
  });
  same(queue.map((group) => [group.kind, group.source.id, group.pendingCount]), [
    ["proposal", "proposal", 1], ["scan", "scan", 1], ["event", "events", 1], ["signal", "signals", 2],
  ]);
  same(companyProfileReviewQueue([scan], [proposal], { signal: "signals" }, { events: [events], signals: [signals] }).map((group) => group.kind),
    ["signal", "proposal", "scan", "event"]);
  // Today's callers pass nothing extra and see exactly what they saw before.
  same(companyProfileReviewQueue([scan], [proposal]).map((group) => group.kind), ["proposal", "scan"]);
  assert.equal(reviewEndpoint("company", queue[2]), "/api/v1/competitive-intelligence/companies/company/event-candidates/events/review");
  assert.equal(reviewEndpoint("company", queue[3]), "/api/v1/competitive-intelligence/companies/company/signal-candidates/signals/review");
  assert.equal(reviewEndpoint("company", queue[1]), "/api/v1/competitive-intelligence/companies/company/profile-scans/scan/review");
});

test("the shared decision list needs a decision per item and a reason per rejection", () => {
  const ids = ["s1", "s2"];
  assert.equal(isDecisionListComplete(ids, { s1: "accept" }, {}), false);
  assert.equal(isDecisionListComplete(ids, { s1: "accept", s2: "reject" }, {}), false);
  assert.equal(isDecisionListComplete(ids, { s1: "accept", s2: "reject" }, { s2: "duplicate" }), true);
  same(buildDecisionList(ids, { decisions: { s1: "edit", s2: "reject" }, reasons: { s2: "duplicate" }, defaults: { s1: "Targets CFOs in mid-market" } }), [
    { itemId: "s1", decision: "edit", editedValue: "Targets CFOs in mid-market" },
    { itemId: "s2", decision: "reject", reasonCode: "duplicate" },
  ]);
});

// --- Portfolio and vocabulary ----------------------------------------------

test("regulators have their own cap of 5 active organisations (D5)", () => {
  same(CI_ACTIVE_ORGANISATION_LIMITS, { competitor: 10, industry_governance: 5 });
  assert.doesNotThrow(() => enforceActiveOrganisationLimit("industry_governance", 4));
  assert.throws(() => enforceActiveOrganisationLimit("industry_governance", 5), /up to 5 active regulators/);
  assert.throws(() => enforceActiveOrganisationLimit("competitor", 10), /up to 10 active competitors/);
});

test("review sites and support sites are source classes with classifier patterns", () => {
  assert.ok(CI_SOURCE_CLASSES.includes("review_site") && CI_SOURCE_CLASSES.includes("support_site"));
  for (const url of ["https://www.g2.com/products/acme/reviews", "https://uk.trustpilot.com/review/acme.com", "https://www.capterra.com/p/1/acme/", "https://sourceforge.net/software/product/Acme/"]) {
    assert.equal(classifyDiscoverySource(url).sourceClass, "review_site", url);
  }
  assert.equal(classifyDiscoverySource("https://support.acme.com/hc/en-us").sourceClass, "support_site");
  assert.equal(classifyDiscoverySource("https://help.acme.com/").sourceClass, "support_site");
  assert.equal(classifyDiscoverySource("https://acme.com/help/getting-started").sourceClass, "support_site");
  assert.equal(classifyDiscoverySource("https://docs.acme.com/").sourceClass, "product_documentation");
  assert.equal(classifyDiscoverySource("https://acme.com/docs/api").sourceClass, "product_documentation");
  assert.equal(classifyDiscoverySource("https://acme.com/blog/post").sourceClass, "blog");
});

test("migration 0029 seeds the eight buying stages and is wired into the local setup", async () => {
  const sql = await readFile(new URL("../drizzle/0029_dossier_foundation.sql", import.meta.url), "utf8");
  for (const slug of ["problem_identification", "solution_exploration", "requirements_building", "supplier_selection", "validation_consensus", "purchase_onboarding", "adoption_use", "renewal_expansion"]) {
    assert.match(sql, new RegExp(`'${slug}'.*'buying_stage'`), slug);
  }
  assert.doesNotMatch(sql, /ALTER TABLE `ci_evidence` |UPDATE `ci_evidence` |DELETE FROM `ci_evidence` /, "evidence stays immutable");
  const setup = await readFile(new URL("../scripts/setup-local-d1.mjs", import.meta.url), "utf8");
  assert.match(setup, /0029_dossier_foundation\.sql/);
});

// --- Real D1: markProcessed idempotency and override feedback ---------------

async function openRepository() {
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
  await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json) VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]')").run();
  for (const id of ["ev1", "ev2"]) {
    await db.prepare(`INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES (?, 'acme', 'Evidence', '2026-08-01T00:00:00.000Z', 'body', 'body', ?, ?)`).bind(id, `${id}-o`, `${id}-n`).run();
  }
  return { mf, db, repository: new D1CompetitiveIntelligenceRepository(db as unknown as D1Database) };
}

test("markProcessed sets processed_at once and links evidence to its product idempotently", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    same(markProcessedStatements(["ev1", "ev1", ""], { type: "signal", id: "sig-1" }, "t").map((s) => s.params), [["ev1", "t", "t"], ["ev1", "signal", "sig-1", "t"]]);
    assert.throws(() => markProcessedStatements(["ev1"], { type: "brief" as never, id: "x" }, "t"), /Unknown evidence product type/);
    await markProcessed(repository, ["ev1", "ev2", "ev1"], { type: "signal", id: "sig-1" }, new Date("2026-08-31T12:00:00.000Z"));
    await markProcessed(repository, ["ev1"], { type: "signal", id: "sig-1" }, new Date("2026-09-01T12:00:00.000Z"));
    await markProcessed(repository, ["ev1"], { type: "knowledge_item", id: "k-1" }, new Date("2026-09-02T12:00:00.000Z"));
    await markProcessed(repository, [], { type: "event", id: "never" });
    assert.equal(await repository.getEvidenceProcessedAt("ev1"), "2026-08-31T12:00:00.000Z", "the first processed_at is kept");
    assert.equal(await repository.getEvidenceProcessedAt("ev2"), "2026-08-31T12:00:00.000Z");
    same((await repository.listEvidenceProducts("ev1")).map((p) => [p.type, p.id]), [["signal", "sig-1"], ["knowledge_item", "k-1"]]);
    same((await repository.listEvidenceProducts("ev2")).map((p) => [p.type, p.id]), [["signal", "sig-1"]]);
    const rows = await db.prepare("SELECT COUNT(*) AS n FROM ci_evidence_products").first<{ n: number }>();
    assert.equal(rows?.n, 3);
    const state = await db.prepare("SELECT review_status AS reviewStatus FROM ci_evidence_workflow_state WHERE evidence_id = 'ev1'").first<{ reviewStatus: string }>();
    assert.equal(state?.reviewStatus, "new", "marking processed does not touch a person's triage");
  } finally {
    await mf.dispose();
  }
});

test("a grade override is stored on the source and recorded as a structured feedback event", async () => {
  const { mf, repository } = await openRepository();
  try {
    const Service = loadCiService();
    let counter = 0;
    const service = new Service({ repository, now: () => now, id: () => `id-${++counter}` });
    const source = await service.createSource("acme", { label: "Docs", url: "https://docs.acme.com/guide", sourceType: "documentation" }) as CiSource;
    assert.equal(source.reliabilityGrade, "C1", "the default grade is recorded at creation");
    assert.equal(source.monitoringState, "monitor");
    const listed = (await repository.listSources("acme"))[0];
    assert.equal(listed.reliabilityGrade, "C1");
    assert.equal(effectiveGrade(listed).origin, "recorded");

    const updated = await service.updateSourceRegister(source.id, { gradeOverride: "b1", registerNote: "Vendor docs verified against the API", reason: "Checked against the live API" });
    assert.equal(updated?.gradeOverride, "B1");
    assert.equal(updated?.registerNote, "Vendor docs verified against the API");
    assert.equal(effectiveGrade(updated!).code, "B1");
    assert.equal(effectiveGrade(updated!).origin, "override");
    const feedback = await repository.listFeedback("source", source.id);
    assert.equal(feedback.length, 1);
    assert.equal(feedback[0].decision, "grade_override");
    assert.equal(feedback[0].outcome, "overridden");
    assert.equal(feedback[0].reason, "Checked against the live API");
    assert.equal(feedback[0].policyVersions.ranking, CI_RANKING_POLICY_VERSION);
    same(feedback[0].pattern, { sourceClass: "product_documentation", host: "docs.acme.com", claimType: 1, fromGrade: "C1", toGrade: "B1" });

    // Same override again: nothing new to record. A note-only edit: no decision either.
    await service.updateSourceRegister(source.id, { gradeOverride: "B1" });
    await service.updateSourceRegister(source.id, { registerNote: "updated note", monitoringState: "collect_once" });
    assert.equal((await repository.listFeedback("source", source.id)).length, 1);
    assert.equal((await repository.getSource(source.id))?.monitoringState, "collect_once");
    await assert.rejects(service.updateSourceRegister(source.id, { gradeOverride: "Z9" }), /one letter A–E/);
    await assert.rejects(service.updateSourceRegister(source.id, { monitoringState: "sometimes" }), /Monitoring state/);
    // Clearing the override is a decision too.
    await service.updateSourceRegister(source.id, { gradeOverride: null });
    assert.equal((await repository.getSource(source.id))?.gradeOverride, null);
    assert.equal((await repository.listFeedback("source", source.id)).length, 2);
  } finally {
    await mf.dispose();
  }
});
