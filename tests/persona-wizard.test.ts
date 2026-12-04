import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { AVATAR_FACES, personaAvatar, suggestAvatars } from "../lib/personas/avatar";
import { isBaselineSource, removeInheritedBaseline } from "../lib/personas/baseline";
import { addProposal, decideProposal, personaWork, proposalSchema, sharedKnowledge } from "../lib/personas/knowledge";
import { redactCv } from "../lib/personas/redact";
import { PersonaRepository } from "../lib/personas/repository";
import { coverage, verifiedExcerpt, type AiDraftOutput, type WizardDraft } from "../lib/personas/wizard";
import { runPersonaDraft } from "../lib/personas/wizard-ai";
import { addWizardSource, applyWizardAction, createWizardDraft, discardWizardDraft } from "../lib/personas/wizard-service";
import { guessEvidenceType } from "../lib/personas/wizard-sources";
import type { AiReasoningRouter } from "../lib/ai-routing/router";
import { ModulePolicyRegistry } from "../lib/ai-routing/module-policy-registry";
import { routingPolicyV1 } from "../lib/ai-routing/routing-policy";
import { normalizeTaskRequest } from "../lib/ai-routing/task-normalizer";

// The real repository SQL against SQLite, with the same migrations a workspace database gets.
function fixture({ baseline = true } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("drizzle/0018_personas.sql", "utf8"));
  if (baseline) sqlite.exec(readFileSync("drizzle/0019_persona_baseline.sql", "utf8"));
  sqlite.exec(readFileSync("drizzle/0044_persona_wizard.sql", "utf8"));
  sqlite.exec("CREATE TABLE workspace_settings (key text PRIMARY KEY NOT NULL, value_json text NOT NULL, updated_at text NOT NULL)");
  const prepare = (query: string): D1PreparedStatement => {
    let bindings: (string | number | null)[] = [];
    const statement = sqlite.prepare(query);
    return {
      bind(...values: unknown[]) { bindings = values as (string | number | null)[]; return this; },
      async first<T>() { return (statement.get(...bindings) ?? null) as T | null; },
      async all<T>() { return { success: true, results: statement.all(...bindings) as T[], meta: {} }; },
      async run<T>() { const result = statement.run(...bindings); return { success: true, results: [] as T[], meta: { changes: Number(result.changes) } }; },
    } as unknown as D1PreparedStatement;
  };
  const db = { prepare } as unknown as D1Database;
  return { sqlite, db, repository: new PersonaRepository(db) };
}
const count = (sqlite: DatabaseSync, table: string) => Number((sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
let sequence = 0;
const clock = { now: () => "2026-11-14T10:00:00.000Z", id: () => `id${String(++sequence).padStart(4, "0")}` };
const frame = { kind: "buyer", title: "Head of Treasury, Ines", roleGroup: "Treasury", segment: "Listed mid-caps", region: "Benelux", vertical: "Logistics" };
const CV = `Jane van der Berg
Head of Treasury
jane.berg@example.com | +31 6 1234 5678 | linkedin.com/in/jane-berg
Keizersgracht 12, Amsterdam

Experience
2015 - 2019 Group Treasurer at Northwind Logistics. Led cash pooling across 14 entities and reduced idle cash by 30%.
2019 - 2024 Head of Treasury. Reports to the CFO and presents liquidity forecasts to the Audit Committee every quarter.
References: Mr Berg is available on request.`;
const converted = (text: string, title = "document") => ({ title, text, fileName: `${title}.pdf`, fileType: "pdf", bytes: null });

test("a member workspace loses the inherited admin baseline once, keeping anything the member edited", async () => {
  const f = fixture();
  try {
    assert.equal(count(f.sqlite, "persona_profiles"), 5); assert.equal(count(f.sqlite, "persona_sources"), 54);
    // The member worked on one inherited persona: it stays, with the document it cites.
    const edited = (await f.repository.get("cfo-martha"))!;
    const proposal = proposalSchema.parse({ revision: 1, category: "challenges", title: "Late changes", after: "Late amendments repeat the review.", confidence: "medium", kind: "observation", sourceTitle: "Notes", excerpt: "We repeated the review." });
    await f.repository.save(addProposal(edited, proposal, "p1", clock.now()), 1);
    await f.repository.saveSource({ id: "src-w-own", title: "Own notes", sourceFile: "Pasted text", sourceType: "interview_notes", relatedPersonas: [], region: "", marketVertical: "", confidence: "medium", content: "My own research.", processedAt: clock.now() });

    const outcome = await removeInheritedBaseline(f.db);
    assert.equal(outcome?.personasRemoved, 4); assert.deepEqual(outcome?.personasKept, ["cfo-martha"]);
    const personas = await f.repository.list();
    assert.deepEqual(personas.map((persona) => persona.id), ["cfo-martha"]);
    const sources = await f.repository.sources();
    assert.ok(sources.some((source) => source.id === "src-w-own"), "the member's own document is untouched");
    assert.equal(sources.filter((source) => source.sourceType === "cv").length, 0, "no inherited CV remains");
    assert.deepEqual(sources.filter((source) => isBaselineSource(source.id)).map((source) => source.id), ["src-cfo-martha"]);
    // A later run does nothing, even if the baseline is re-seeded by a repeated migration.
    assert.equal(await removeInheritedBaseline(f.db), null);
  } finally { f.sqlite.close(); }
});

test("an untouched member workspace ends empty", async () => {
  const f = fixture();
  try {
    await removeInheritedBaseline(f.db);
    assert.equal(count(f.sqlite, "persona_profiles"), 0); assert.equal(count(f.sqlite, "persona_sources"), 0);
  } finally { f.sqlite.close(); }
});

test("the repository gate finishes workspace preparation before the first persona query", async () => {
  const f = fixture();
  try {
    let runs = 0; let pending: Promise<void> | null = null;
    const repository = new PersonaRepository(f.db, () => pending ??= removeInheritedBaseline(f.db).then(() => { runs += 1; }));
    assert.deepEqual(await repository.list(), []);
    assert.deepEqual(await repository.sources(), []);
    assert.equal(runs, 1);
  } finally { f.sqlite.close(); }
});

test("CV redaction removes the name and contact details and keeps the career", () => {
  const { text, count: removed } = redactCv(CV);
  for (const secret of ["Jane", "Berg", "jane.berg@example.com", "1234 5678", "linkedin.com/in", "Keizersgracht 12"]) assert.ok(!text.includes(secret), `${secret} should be removed`);
  for (const kept of ["Head of Treasury", "2015 - 2019", "Northwind Logistics", "14 entities", "30%", "Audit Committee"]) assert.ok(text.includes(kept), `${kept} should stay`);
  assert.ok(removed >= 6);
  // A document that does not open with a name loses nothing but contact details.
  assert.equal(redactCv("Senior Controller\nOwns the monthly close for 2019 - 2024.").text, "Senior Controller\nOwns the monthly close for 2019 - 2024.");
});

test("evidence coverage sets the minimum and names the shortfall", () => {
  const some = coverage([...Array(5).fill({ evidenceType: "cv" }), { evidenceType: "job_description" }]);
  assert.equal(some.meetsMinimum, false);
  assert.deepEqual(some.shortfalls, ["1 more job description", "2 more company reports"]);
  const enough = coverage([...Array(5).fill({ evidenceType: "cv" }), ...Array(2).fill({ evidenceType: "job_description" }), ...Array(2).fill({ evidenceType: "company_report" })]);
  assert.equal(enough.meetsMinimum, true);
  assert.equal(enough.rows.find((row) => row.type === "interview_notes")?.state, "minimum");
});

test("excerpts must be in the source; type guesses follow the file name then the text", () => {
  assert.equal(verifiedExcerpt("Led cash   pooling\nacross 14 entities.", "Led cash pooling across 14 entities."), "Led cash pooling across 14 entities.");
  assert.equal(verifiedExcerpt("Led cash pooling across 14 entities.", "Led cash pooling across 40 entities."), null);
  assert.equal(verifiedExcerpt("Treasury", "Treasury"), null, "too short to be evidence");
  assert.equal(guessEvidenceType("Annual Report 2025", ""), "company_report");
  assert.equal(guessEvidenceType("scan0041", "Work experience\nEducation\nSkills"), "cv");
  assert.equal(guessEvidenceType("posting", "We are looking for a Head of Treasury. Requirements: ..."), "job_description");
});

test("avatars are human faces, stable per persona, and avoid faces already in use", () => {
  assert.equal(personaAvatar({ id: "cfo-martha", title: "CFO, Martha" }), "👩‍💼");
  assert.equal(personaAvatar({ id: "x", title: "X", avatar: "🧔" }), "🧔");
  assert.equal(personaAvatar({ id: "abc", title: "A" }), personaAvatar({ id: "abc", title: "A" }));
  assert.equal(personaAvatar({ id: "x", title: "X", avatar: "📈" }), personaAvatar({ id: "x", title: "X" }), "anything but an offered face is ignored");
  const taken: string[] = AVATAR_FACES.slice(0, 10);
  const offered = suggestAvatars("draft-1", taken, 12);
  assert.equal(new Set(offered).size, 12);
  assert.ok(offered.every((face) => !taken.includes(face)));
});

test("wizard: upload, AI draft with verified quotes, review, publish into the shared knowledge model", async () => {
  const f = fixture({ baseline: false });
  try {
    const draft = await createWizardDraft(f.repository, frame, clock);
    assert.equal(draft.step, "plan");
    // A CV needs explicit consent and is stored only in redacted form, under a neutral title.
    await assert.rejects(addWizardSource(f.repository, draft.id, { converted: converted(CV, "Jane van der Berg CV"), evidenceType: "cv", revision: 1, cvConsent: false }, clock), /Confirm that you may use/);
    const withCv = await addWizardSource(f.repository, draft.id, { converted: converted(CV, "Jane van der Berg CV"), evidenceType: "cv", revision: 1, cvConsent: true }, clock);
    const cv = (await f.repository.source(withCv.source.id))!;
    assert.ok(!JSON.stringify(cv).includes("Jane") && !JSON.stringify(cv).includes("Berg"));
    assert.ok(cv.id.startsWith("src-w-") && cv.wizardDraftId === draft.id && cv.originalKey === null);
    // A stale tab cannot add to the draft, and its document is not left behind.
    await assert.rejects(addWizardSource(f.repository, draft.id, { converted: converted("x".repeat(300)), evidenceType: "interview_notes", revision: 1, cvConsent: false }, clock), /changed in another tab/);
    assert.equal(count(f.sqlite, "persona_sources"), 1);
    const report = "Northwind Logistics Annual Report 2025. Refinancing of the syndicated facility falls due in 2027, and the Audit Committee reviews liquidity headroom every quarter.";
    const stored: string[] = [];
    const withReport = await addWizardSource(f.repository, draft.id, { converted: { ...converted(report, "Northwind annual report 2025"), bytes: new ArrayBuffer(4) }, evidenceType: "", revision: 2, cvConsent: false },
      { ...clock, storeOriginal: async (_bytes, type, name) => { stored.push(`${type}:${name}`); return { key: "files/abc.pdf" }; } });
    assert.equal(withReport.source.evidenceType, "company_report", "detected from the file name");
    assert.deepEqual(stored, ["pdf:Northwind annual report 2025.pdf"], "originals are kept for everything except CVs");

    const output: AiDraftOutput = {
      summary: "Owns group liquidity and reports to the CFO.", primaryPainPoint: "Fragmented cash visibility.", primaryValueAngle: "One view of liquidity.",
      buyingRoles: ["evaluator", "champion"], stakeholders: ["CFO", "Audit Committee"], companyCharacteristics: [{ name: "listing", value: "Listed" }],
      claims: [
        { category: "professional_context", title: "Reports to the CFO", content: "Treasury leads report to the CFO and brief the Audit Committee.", kind: "observation", confidence: "medium", documentId: "d1", excerpt: "Reports to the CFO and presents liquidity forecasts to the Audit Committee every quarter." },
        { category: "solution_triggers", title: "Refinancing deadline", content: "An upcoming refinancing raises scrutiny of liquidity.", kind: "inference", confidence: "low", documentId: "d2", excerpt: "Refinancing of the syndicated facility falls due in 2027" },
        { category: "challenges", title: "Invented", content: "Not in any document.", kind: "observation", confidence: "high", documentId: "d1", excerpt: "Struggles with seventeen disconnected bank portals every morning." },
        { category: "not_a_topic", title: "Bad topic", content: "x", kind: "observation", confidence: "high", documentId: "d2", excerpt: "Refinancing of the syndicated facility falls due in 2027" },
      ],
      purchaseCycle: [{ stepId: "evaluation", roles: ["evaluator"], contribution: "Tests bank connectivity." }, { stepId: "nonsense", roles: [], contribution: "x" }],
    };
    let sent: { documents: { id: string; type: string; text: string }[] } | null = null;
    const router = { execute: async (request: { input: typeof sent; maxCostUsd: number; moduleId: string }) => {
      sent = request.input; assert.equal(request.maxCostUsd, 0.5); assert.equal(request.moduleId, "personas");
      // A full draft outlasts the standard tier's 30-second ceiling.
      const normalized = normalizeTaskRequest(request as never, routingPolicyV1, new ModulePolicyRegistry().get("personas"));
      assert.equal(normalized.task.maxLatencyMs, 180_000);
      assert.equal(normalized.task.qualityTier, "high");
      return { taskId: "task-1", moduleId: "personas", status: "completed", output, selectedModelId: "mock-model", attempts: [], validation: { passed: true, checks: [] }, routing: { policyVersion: "", reasonCode: "", explanation: "" }, usage: { estimatedCostUsd: 0.04, latencyMs: 1 } };
    } } as unknown as AiReasoningRouter;
    const runDraft = (current: WizardDraft, sources: Parameters<typeof runPersonaDraft>[1]) => runPersonaDraft(current, sources, { router, ...clock });
    const { draft: drafted } = await applyWizardAction(f.repository, draft.id, { action: "draft", revision: 3 }, { ...clock, runDraft }) as { draft: WizardDraft };
    assert.ok(!JSON.stringify(sent).includes("Jane"), "the model never sees the candidate's name");
    assert.deepEqual(sent!.documents.map((document) => document.type), ["cv", "company_report"]);
    assert.equal(drafted.claims.length, 2); assert.equal(drafted.ai?.claimsDropped, 2); assert.equal(drafted.ai?.costUsd, 0.04);
    assert.deepEqual(drafted.profile.purchaseCycle.map((stage) => stage.stepId), ["evaluation"]);
    assert.equal(drafted.step, "review");

    // Accept one claim, leave one undecided, pick a face, publish.
    let current = drafted;
    for (const action of [
      { action: "claim", claimId: drafted.claims[0].id, decision: "accepted" },
      { action: "avatar", avatar: "🧔" },
    ]) current = (await applyWizardAction(f.repository, draft.id, { ...action, revision: current.revision }, clock) as { draft: WizardDraft }).draft;
    await assert.rejects(applyWizardAction(f.repository, draft.id, { action: "avatar", avatar: "📈", revision: current.revision }, clock), /offered faces/);
    const { persona } = await applyWizardAction(f.repository, draft.id, { action: "publish", revision: current.revision }, clock) as { persona: NonNullable<Awaited<ReturnType<PersonaRepository["get"]>>> };
    assert.equal(persona.kind, "buyer"); assert.equal(persona.avatar, "🧔");
    assert.equal(persona.hypothesis, true, "one CV and one report are below the evidence minimum");
    assert.deepEqual(persona.roleInBuyingProcess, ["evaluator", "champion"]);
    assert.equal(persona.icp.companyCharacteristics.region, "Benelux");
    const saved = (await f.repository.get(persona.id))!;
    assert.equal(sharedKnowledge(saved).knowledge.length, 1, "the accepted claim is shared knowledge with its source");
    assert.equal(saved.blocks[0].sources[0].documentId, cv.id);
    assert.equal(personaWork(saved).decisions.length, 1, "the undecided claim waits in the review queue");
    // The existing review flow takes over from here.
    const decided = await f.repository.save(decideProposal(saved, { revision: 1, proposalId: personaWork(saved).decisions[0].id, decision: "accepted" }, clock.now()), 1);
    assert.equal(sharedKnowledge(decided).knowledge.length, 2);
    assert.equal(await f.repository.draft(draft.id), null, "the draft is gone once published");
    assert.deepEqual((await f.repository.source(cv.id))!.relatedPersonas, [persona.id]);
  } finally { f.sqlite.close(); }
});

test("wizard: end users carry no buying roles; retagging to CV redacts; discarding deletes the draft's documents", async () => {
  const f = fixture({ baseline: false });
  try {
    const draft = await createWizardDraft(f.repository, { ...frame, kind: "user", title: "Treasury analyst" }, clock);
    assert.deepEqual(draft.profile.roles, ["end user"]);
    const added = await addWizardSource(f.repository, draft.id, { converted: { ...converted(CV, "notes"), bytes: new ArrayBuffer(4) }, evidenceType: "interview_notes", revision: 1, cvConsent: false },
      { ...clock, storeOriginal: async () => ({ key: "files/def.pdf" }) });
    assert.ok((await f.repository.source(added.source.id))!.content.includes("Jane"));
    const deleted: string[] = [];
    const { draft: tagged } = await applyWizardAction(f.repository, draft.id, { action: "tagSource", sourceId: added.source.id, evidenceType: "cv", region: "", vertical: "", revision: 2 }, { ...clock, deleteOriginal: async (key) => { deleted.push(key); } }) as { draft: WizardDraft };
    const source = (await f.repository.source(added.source.id))!;
    assert.ok(!JSON.stringify(source).includes("Jane") && source.originalKey === null);
    assert.deepEqual(deleted, ["files/def.pdf"], "the kept original of a document that turned out to be a CV is deleted");
    assert.ok(tagged.sources[0].redactions > 0);
    const { draft: profiled } = await applyWizardAction(f.repository, draft.id, { action: "profile", summary: "Runs daily cash positioning.", primaryPainPoint: "", primaryValueAngle: "", roles: ["decision-maker"], stakeholders: [], purchaseCycle: [{ stepId: "need", roleBadges: [], contribution: "x" }], revision: tagged.revision }, clock) as { draft: WizardDraft };
    assert.deepEqual(profiled.profile.roles, ["end user"]); assert.deepEqual(profiled.profile.purchaseCycle, []);
    await discardWizardDraft(f.repository, draft.id);
    assert.equal(count(f.sqlite, "persona_sources"), 0); assert.equal(count(f.sqlite, "persona_wizard_drafts"), 0);
  } finally { f.sqlite.close(); }
});

test("wizard: starting a draft and publishing it are safe to repeat after a lost response", async () => {
  const f = fixture({ baseline: false });
  try {
    const DRAFT_ID = "5d1e2f3a-aaaa-4bbb-8ccc-1234567890ab";
    const first = await createWizardDraft(f.repository, { ...frame, kind: "user", title: "Analyst", draftId: DRAFT_ID }, clock);
    const again = await createWizardDraft(f.repository, { ...frame, kind: "user", title: "Analyst", draftId: DRAFT_ID }, clock);
    assert.equal(first.id, DRAFT_ID);
    assert.deepEqual([again.id, again.revision], [DRAFT_ID, 1]);
    assert.equal(count(f.sqlite, "persona_wizard_drafts"), 1, "a repeated start never creates a second draft");
    assert.ok(!("draftId" in again.frame), "the request ID is not part of the stored frame");
    const { draft: profiled } = await applyWizardAction(f.repository, DRAFT_ID, { action: "profile", revision: 1, summary: "Prepares the monthly close.", roles: [], stakeholders: [], purchaseCycle: [] }, clock) as { draft: WizardDraft };

    const published = await applyWizardAction(f.repository, DRAFT_ID, { action: "publish", revision: profiled.revision }, clock) as { persona: { id: string } };
    assert.equal(published.persona.id, `p-${DRAFT_ID}`, "the same draft always publishes as the same persona");
    assert.equal(await f.repository.draft(DRAFT_ID), null);
    // The response was lost: the browser asks again and is shown the persona, not an error and not a second persona.
    const retried = await applyWizardAction(f.repository, DRAFT_ID, { action: "publish", revision: profiled.revision }, clock) as { persona: { id: string } };
    assert.equal(retried.persona.id, published.persona.id);
    assert.equal(count(f.sqlite, "persona_profiles"), 1);
    await assert.rejects(applyWizardAction(f.repository, "5d1e2f3a-bbbb-4bbb-8ccc-1234567890ab", { action: "publish", revision: 1 }, clock), /no longer exists/, "a draft that never existed is still not found");

    // An attempt cut off after creating the persona but before removing the draft is finished by the retry.
    const SECOND = "5d1e2f3a-cccc-4bbb-8ccc-1234567890ab";
    await createWizardDraft(f.repository, { ...frame, kind: "user", title: "Planner", draftId: SECOND }, clock);
    const { draft: second } = await applyWizardAction(f.repository, SECOND, { action: "profile", revision: 1, summary: "Plans the quarter.", roles: [], stakeholders: [], purchaseCycle: [] }, clock) as { draft: WizardDraft };
    const { publishPersona, publishedPersonaId } = await import("../lib/personas/wizard");
    await f.repository.create(publishPersona(second, [], publishedPersonaId(SECOND), clock.now()));
    const finished = await applyWizardAction(f.repository, SECOND, { action: "publish", revision: second.revision }, clock) as { persona: { id: string } };
    assert.equal(finished.persona.id, `p-${SECOND}`);
    assert.equal(await f.repository.draft(SECOND), null, "the draft is removed by the retry");
    assert.equal(count(f.sqlite, "persona_profiles"), 2);
  } finally { f.sqlite.close(); }
});
