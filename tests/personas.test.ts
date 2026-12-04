import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { findSavedProposal, proposalOutcome, addProposal, changePersonaLifecycle, createPersonaSchema, decideProposal, editPersona, editPersonaSchema, makePersona, matchesPersona, needsPersonaValidation, pendingDecisionLabel, personaWork, proposalSchema, sharedKnowledge, validationClaimLabel } from "../lib/personas/knowledge";
import { PersonaRepository } from "../lib/personas/repository";
import { readPersonaRequest } from "../lib/personas/http";
import { JOURNEY_STAGES } from "../lib/personas/types";
import { JOURNEY_CONTENT_CROSSWALK, relatedStageHref } from "../lib/personas/stage-crosswalk";
import { CI_BUYING_STAGE_SLUGS } from "../lib/competitive-intelligence/stage-prior";
import { workingContextHref } from "../lib/working-context";
import { loadServerModule } from "./helpers/server-module";

// Run the real repository SQL against SQLite, including conditional updates.
function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  const schema = readFileSync("drizzle/0018_personas.sql", "utf8");
  const seed = readFileSync("drizzle/0019_persona_baseline.sql", "utf8");
  sqlite.exec(schema); sqlite.exec(seed);
  const prepare = (query: string): D1PreparedStatement => {
    let bindings: (string | number | null)[] = [];
    const statement = sqlite.prepare(query);
    return {
      bind(...values: unknown[]) { bindings = values as (string | number | null)[]; return this; },
      async first<T>() { return (statement.get(...bindings) ?? null) as T | null; },
      async all<T>() { return { success: true, results: statement.all(...bindings) as T[], meta: {} }; },
      async run<T>() { const result = statement.run(...bindings); return { success: true, results: [] as T[], meta: { changes: Number(result.changes) } }; },
    };
  };
  const db: D1Database = { prepare, batch: async () => { throw new Error("Not used"); }, exec: async () => { throw new Error("Not used"); }, dump: async () => { throw new Error("Not used"); } };
  return { sqlite, schema, seed, repository: new PersonaRepository(db), anotherRepository: new PersonaRepository(db) };
}
const now = "2026-09-24T12:00:00.000Z";
const input = () => proposalSchema.parse({ revision: 1, category: "challenges", title: "Late changes", after: "Late amendments increase final review effort.", confidence: "medium", kind: "observation", sourceTitle: "Interview notes", excerpt: "We repeated the review after the late changes." });

test("prototype migration preserves five personas and 54 full sources, with honest shared knowledge", async () => {
  const f = fixture();
  try {
    const personas = await f.repository.list(); const sources = await f.repository.sources();
    assert.equal(personas.length, 5); assert.equal(sources.length, 54);
    assert.equal(sources.filter((s) => s.sourceType === "cv").length, 49);
    const sourceIds = new Set(sources.map((s) => s.id));
    for (const p of personas) {
      for (const b of p.blocks) for (const s of b.sources) assert.ok(s.documentId === "needs-source" || sourceIds.has(s.documentId));
      for (const stage of p.purchaseCycle) assert.ok(JOURNEY_STAGES.some(([id]) => id === stage.stepId));
      assert.ok(sharedKnowledge(p).knowledge.every((b) => b.status !== "needs_review"));
    }
    assert.ok(sources.every((s) => s.content.length > 100));
    const esg = personas.find((p) => p.id === "sustainability-lead")!;
    assert.equal(esg.hypothesis, true); assert.equal(sharedKnowledge(esg).knowledge.length, 0);
    const cfo = personas.find((p) => p.id === "cfo-martha")!;
    assert.equal(sharedKnowledge(cfo).knowledge.length, 6);
    assert.ok(matchesPersona(cfo, "DACH"));
    assert.ok(!matchesPersona(cfo, "nonexistent-query-123"));
  } finally { f.sqlite.close(); }
});

test("proposal, acceptance, persistence and repeat import preserve source history and edits", async () => {
  const f = fixture();
  try {
    const persona = (await f.repository.get("cfo-martha"))!;
    const proposed = await f.repository.save(addProposal(persona, input(), "proposal-1", now), 1);
    assert.equal(sharedKnowledge(proposed).knowledge.length, 6);
    assert.equal(proposed.proposals[0].status, "pending");
    const accepted = await f.repository.save(decideProposal(proposed, { revision: 2, proposalId: "proposal-1", decision: "accepted" }, now), 2);
    assert.equal(sharedKnowledge(accepted).knowledge.length, 7);
    assert.equal(accepted.proposals[0].status, "accepted");
    f.sqlite.exec(f.schema); f.sqlite.exec(f.seed);
    const reloaded = (await f.anotherRepository.get(persona.id))!;
    assert.deepEqual(reloaded, accepted);
    assert.equal(reloaded.blocks.at(-1)?.sources[0].excerpt, input().excerpt);
    assert.throws(() => decideProposal(reloaded, { revision: 3, proposalId: "proposal-1", decision: "accepted" }, now), /already been reviewed/);
  } finally { f.sqlite.close(); }
});

test("concurrent reviewers cannot overwrite updates and stale conflicting proposals cannot replace new knowledge", async () => {
  const f = fixture();
  try {
    const original = (await f.repository.get("cfo-martha"))!; const block = original.blocks[0];
    const a = addProposal(original, { ...input(), blockId: block.id, category: block.category }, "first", now);
    await f.repository.save(a, 1);
    await assert.rejects(() => f.anotherRepository.save(addProposal(original, input(), "racing", now), 1), /Someone updated/);
    const b = addProposal(a, { ...input(), blockId: block.id, category: block.category, after: "Conflicting new account" }, "second", now);
    await f.repository.save(b, 2);
    const accepted = decideProposal(b, { revision: 3, proposalId: "first", decision: "accepted" }, now);
    await f.repository.save(accepted, 3);
    assert.equal(accepted.blocks[0].sources.length, block.sources.length + 1);
    assert.throws(() => decideProposal(accepted, { revision: 4, proposalId: "second", decision: "accepted" }, now), /original knowledge changed/);
    const rejected = decideProposal(accepted, { revision: 4, proposalId: "second", decision: "rejected" }, now);
    await f.repository.save(rejected, 4);
    assert.deepEqual(rejected.blocks, accepted.blocks);
    assert.equal(rejected.proposals.find((p) => p.id === "second")?.status, "rejected");
  } finally { f.sqlite.close(); }
});

test("new personas persist without invented evidence, invalid targets and duplicate pending claims are rejected", async () => {
  const f = fixture();
  try {
    const newPersona = makePersona(createPersonaSchema.parse({ title: "Research lead", roleGroup: "Research", summary: "Research owner", roles: "champion, evaluator", segment: "Enterprise" }), "new-persona", now);
    await f.repository.create(newPersona);
    assert.deepEqual((await f.anotherRepository.get(newPersona.id))?.roleInBuyingProcess, ["champion", "evaluator"]);
    assert.equal(sharedKnowledge(newPersona).knowledge.length, 0);
    assert.throws(() => addProposal(newPersona, { ...input(), blockId: "missing" }, "bad", now), /no longer exists/);
    const proposed = addProposal(newPersona, input(), "one", now);
    assert.throws(() => addProposal(proposed, input(), "two", now), /already waiting/);
    assert.equal(await f.repository.get("missing"), null);
    assert.equal(await f.repository.source("missing"), null);
  } finally { f.sqlite.close(); }
});

test("input validation rejects unsafe URLs, blank evidence and oversized claims", () => {
  assert.equal(proposalSchema.safeParse({ ...input(), sourceUrl: "javascript:alert(1)" }).success, false);
  assert.equal(proposalSchema.safeParse({ ...input(), excerpt: "  " }).success, false);
  assert.equal(proposalSchema.safeParse({ ...input(), after: "x".repeat(6001) }).success, false);
  assert.equal(proposalSchema.safeParse({ ...input(), sourceId: "x", evidenceId: "y" }).success, false);
  assert.equal(proposalSchema.safeParse({ ...input(), revision: -1 }).success, false);
});

test("accepted interpretations retain their evidence relationship in the shared layer", () => {
  const persona = makePersona(createPersonaSchema.parse({ title: "Buyer", roleGroup: "Finance", summary: "A hypothesis", roles: "evaluator", segment: "Enterprise" }), "buyer", now);
  const proposal = addProposal(persona, { ...input(), kind: "inference" }, "interpretation", now);
  const accepted = decideProposal(proposal, { revision: 2, proposalId: "interpretation", decision: "accepted" }, now);
  assert.equal(sharedKnowledge(accepted).knowledge[0].kind, "inference");
  assert.equal(sharedKnowledge(accepted).hypothesis, true);
});

test("persona write boundary rejects cross-site, non-JSON, malformed and oversized requests", async () => {
  const request = (body: string, extra: Record<string, string> = {}) => new Request("http://localhost:3000/api/v1/personas", { method: "POST", headers: { "content-type": "application/json", ...extra }, body });
  assert.deepEqual(await readPersonaRequest(request('{"title":"buyer"}')), { title: "buyer" });
  await assert.rejects(() => readPersonaRequest(request("{}", { origin: "https://attacker.example" })), /workspace/);
  await assert.rejects(() => readPersonaRequest(request("{}", { "sec-fetch-site": "cross-site" })), /workspace/);
  await assert.rejects(() => readPersonaRequest(request("{}", { "content-type": "text/plain" })), /JSON request/);
  await assert.rejects(() => readPersonaRequest(request("not JSON")), /Invalid JSON/);
  await assert.rejects(() => readPersonaRequest(request("x".repeat(40_001))), /40 KB/);
});

test("API verifies quoted library and market evidence and keeps canonical provenance", async () => {
  const f = fixture();
  try {
    const route = loadServerModule<typeof import("../app/api/v1/personas/[personaId]/route")>("app/api/v1/personas/[personaId]/route.ts", {
      "@/lib/personas/server": { getPersonaRepository: () => f.repository },
      "@/lib/competitive-intelligence/repository": { getCiRepository: () => ({ getEvidence: async (id: string) => id === "signal-1" ? { id, title: "Canonical market source", normalizedContent: "Financial teams repeat manual reviews." } : null }) },
    });
    const post = (body: object) => route.POST(new Request("http://localhost:3000/api/v1/personas/cfo-martha", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ personaId: "cfo-martha" }) });
    const source = (await f.repository.source("src-cfo-martha"))!;
    let response = await post({ ...input(), sourceId: source.id, sourceTitle: "Forged title", excerpt: source.content.slice(0, 200) });
    assert.equal(response.status, 201);
    let persona = (await response.json()).persona;
    assert.equal(persona.proposals[0].source.documentTitle, source.title);
    assert.equal(persona.proposals[0].source.sourceType, "persona_pdf");
    response = await post({ ...input(), revision: 2, evidenceId: "signal-1", excerpt: "Invented quotation" });
    assert.equal(response.status, 400);
    response = await post({ ...input(), revision: 2, evidenceId: "missing", after: "New claim" });
    assert.equal(response.status, 404);
    response = await post({ ...input(), revision: 2, evidenceId: "signal-1", sourceTitle: "Forged title", after: "Repeated reviews waste time.", excerpt: "Financial teams repeat manual reviews." });
    assert.equal(response.status, 201);
    persona = (await response.json()).persona;
    assert.equal(persona.proposals[0].source.documentId, "market:signal-1");
    assert.equal(persona.proposals[0].source.documentTitle, "Canonical market source");
    assert.equal(persona.proposals[0].source.sourceType, "market_signal");
  } finally { f.sqlite.close(); }
});

test("all creation fields can be corrected without replacing research, identity or nested context", async () => {
  const f = fixture();
  try {
    const original = (await f.repository.get("cfo-martha"))!;
    const fields = editPersonaSchema.parse({ action: "edit", revision: 1, title: "Corrected buyer", roleGroup: "New group", summary: "Corrected context", roles: "champion, approver", segment: "New segment" });
    const edited = await f.repository.save(editPersona(original, fields, now), 1);
    const reloaded = (await f.anotherRepository.get(original.id))!;
    assert.deepEqual(reloaded, edited);
    assert.equal(edited.title, fields.title); assert.equal(edited.roleGroup, fields.roleGroup);
    assert.equal(edited.summary, fields.summary); assert.equal(edited.icp.segment, fields.segment);
    assert.deepEqual(edited.roleInBuyingProcess, ["champion", "approver"]);
    assert.ok(matchesPersona(edited, "approver"));
    assert.deepEqual(edited.icp.companyCharacteristics, original.icp.companyCharacteristics);
    assert.deepEqual(edited.icp.salesNotes, original.icp.salesNotes);
    assert.deepEqual(edited.blocks, original.blocks); assert.deepEqual(edited.proposals, original.proposals);
    assert.deepEqual(edited.purchaseCycle, original.purchaseCycle);
    assert.equal(edited.hypothesis, original.hypothesis); assert.equal(edited.createdAt, original.createdAt);
    assert.equal(edited.revision, 2); assert.equal(edited.updatedAt, now);
    assert.throws(() => editPersona(edited, fields, now), /persona changed/);
    await assert.rejects(f.anotherRepository.save(editPersona(original, { ...fields, title: "Lost edit" }, now), 1), /Someone updated/);
    assert.equal((await f.repository.get(original.id))!.title, fields.title);
    for (const field of ["title", "roleGroup", "summary", "roles", "segment"]) {
      assert.equal(editPersonaSchema.safeParse({ ...fields, [field]: " " }).success, false, field);
    }
    assert.equal(createPersonaSchema.safeParse({ ...fields, roles: ", , " }).success, false);
  } finally { f.sqlite.close(); }
});

test("decision and validation queues reconcile with shared knowledge, including source-less baseline claims", async () => {
  const f = fixture();
  try {
    const personas = await f.repository.list();
    assert.equal(pendingDecisionLabel(1), "1 pending decision"); assert.equal(pendingDecisionLabel(0), "0 pending decisions");
    assert.equal(validationClaimLabel(1), "1 claim needing validation"); assert.equal(validationClaimLabel(2), "2 claims needing validation");
    for (const persona of personas) {
      const shared = sharedKnowledge(persona); const work = personaWork(persona);
      assert.equal(work.decisions.length, shared.pendingUpdates);
      assert.equal(work.validation.length, shared.unresolvedKnowledge);
      assert.equal(work.validation.length + shared.knowledge.length, persona.blocks.length);
      assert.ok(work.decisions.every((proposal) => proposal.status === "pending"));
    }
    const persona = personas[0];
    const block = { ...persona.blocks[0], status: "baseline" as const, sources: [] };
    assert.ok(needsPersonaValidation(block), "lack of a source needs validation even without needs_review status");
    const unvalidated = { ...persona, blocks: [block], proposals: [] };
    const proposed = addProposal(unvalidated, { ...input(), blockId: block.id, category: block.category }, "validate", now);
    assert.equal(personaWork(proposed).validation.length, 1, "proposal alone does not validate a claim");
    assert.equal(personaWork(proposed).decisions.length, 1);
    const rejected = decideProposal(proposed, { revision: proposed.revision, proposalId: "validate", decision: "rejected" }, now);
    assert.equal(personaWork(rejected).validation.length, 1); assert.equal(personaWork(rejected).decisions.length, 0);
    const accepted = decideProposal(proposed, { revision: proposed.revision, proposalId: "validate", decision: "accepted" }, now);
    assert.equal(personaWork(accepted).validation.length, 0); assert.equal(personaWork(accepted).decisions.length, 0);
    assert.equal(sharedKnowledge(accepted).knowledge.length, 1);
  } finally { f.sqlite.close(); }
});

test("archive and restore preserve aggregate history and active consumers exclude archived personas by default", async () => {
  const f = fixture();
  try {
    const original = (await f.repository.get("cfo-martha"))!;
    const proposed = addProposal(original, input(), "archive-pending", now);
    await f.repository.save(proposed, 1);
    const archived = changePersonaLifecycle(proposed, { action: "archive", revision: 2 }, now);
    await f.repository.save(archived, 2);
    assert.equal((await f.repository.list()).length, 4);
    assert.equal((await f.repository.list({ includeArchived: true })).length, 5);
    assert.deepEqual((await f.repository.get(original.id))?.proposals, proposed.proposals);
    assert.throws(() => addProposal(archived, { ...input(), revision: 3 }, "blocked", now), /Restore/);
    assert.throws(() => decideProposal(archived, { proposalId: "archive-pending", decision: "accepted", revision: 3 }, now), /Restore/);
    assert.throws(() => editPersona(archived, { action: "edit", revision: 3, title: "Changed", roleGroup: "Finance", summary: "Draft", roles: "buyer", segment: "SMB" }, now), /Restore/);
    assert.throws(() => changePersonaLifecycle(archived, { action: "restore", revision: 2 }, now), /persona changed/);
    const restored = changePersonaLifecycle(archived, { action: "restore", revision: 3 }, now);
    await f.repository.save(restored, 3);
    assert.equal((await f.repository.list()).length, 5);
    assert.deepEqual(restored.blocks, original.blocks); assert.deepEqual(restored.purchaseCycle, original.purchaseCycle);
    assert.deepEqual(restored.proposals, proposed.proposals);
    assert.throws(() => changePersonaLifecycle(restored, { action: "restore", revision: 4 }, now), /already changed/);
  } finally { f.sqlite.close(); }
});

test("persona API correction, archive, shared lists and restore enforce revisions and read-only state", async () => {
  const f = fixture();
  try {
    const bindings = { "@/lib/personas/server": { getPersonaRepository: () => f.repository } };
    const route = loadServerModule<typeof import("../app/api/v1/personas/[personaId]/route")>("app/api/v1/personas/[personaId]/route.ts", {
      ...bindings, "@/lib/competitive-intelligence/repository": { getCiRepository: () => { throw new Error("Unexpected evidence lookup"); } },
    });
    const collection = loadServerModule<typeof import("../app/api/v1/personas/route")>("app/api/v1/personas/route.ts", bindings);
    const request = (body: object) => new Request("http://localhost:3000/api/v1/personas/cfo-martha", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const post = (body: object) => route.POST(request(body), { params: Promise.resolve({ personaId: "cfo-martha" }) });
    const fields = { action: "edit", revision: 1, title: "Corrected CFO", roleGroup: "Finance", summary: "Updated profile", roles: "approver", segment: "Enterprise" };
    assert.equal((await post({ ...fields, revision: undefined })).status, 400);
    assert.equal((await post({ ...fields, summary: "" })).status, 400);
    let response = await post(fields);
    assert.equal(response.status, 200); assert.equal((await response.json()).persona.revision, 2);
    assert.equal((await post(fields)).status, 409);
    f.sqlite.exec("CREATE TRIGGER refuse_persona_update BEFORE UPDATE ON persona_profiles BEGIN SELECT RAISE(ABORT, 'save failure'); END");
    assert.equal((await post({ ...fields, revision: 2, title: "Not persisted" })).status, 503);
    assert.equal((await f.repository.get("cfo-martha"))!.title, fields.title);
    f.sqlite.exec("DROP TRIGGER refuse_persona_update");
    response = await post({ action: "archive", revision: 2 });
    assert.equal(response.status, 200);
    for (const body of [{ ...fields, revision: 3 }, { ...input(), revision: 3 }, { revision: 3, proposalId: "x", decision: "accepted" }]) assert.equal((await post(body)).status, 409);
    let shared = await (await collection.GET(new Request("http://localhost:3000/api/v1/personas?view=shared"))).json();
    assert.ok(!shared.personas.some((persona: { id: string }) => persona.id === "cfo-martha"));
    assert.equal((await post({ action: "restore", revision: 2 })).status, 409);
    assert.equal((await post({ action: "restore", revision: 3 })).status, 200);
    shared = await (await collection.GET(new Request("http://localhost:3000/api/v1/personas?view=shared"))).json();
    assert.ok(shared.personas.some((persona: { id: string; title: string }) => persona.id === "cfo-martha" && persona.title === fields.title));
    assert.equal((await post({ action: "unknown", ...input(), revision: 4 })).status, 400);
    // Intentional variants are permitted; names are not identity keys and never auto-merge.
    const variant = await collection.POST(request({ ...fields, segment: "Distinct segment" }));
    assert.equal(variant.status, 201);
    const second = (await variant.json()).persona;
    assert.notEqual(second.id, "cfo-martha"); assert.equal(second.title, fields.title);
  } finally { f.sqlite.close(); }
});

test("stage crosswalk covers every committee stage, leaves non-equivalent work unmapped and links exact content filters", () => {
  assert.deepEqual(Object.keys(JOURNEY_CONTENT_CROSSWALK).sort(), JOURNEY_STAGES.map(([id]) => id).sort());
  for (const mapping of Object.values(JOURNEY_CONTENT_CROSSWALK)) {
    assert.ok(mapping.explanation.length > 25);
    for (const stage of mapping.stages) {
      assert.ok(CI_BUYING_STAGE_SLUGS.includes(stage));
      const url = new URL(relatedStageHref(stage), "http://localhost");
      assert.equal(url.pathname, "/exploration"); assert.equal(url.searchParams.get("tab"), "signals");
      assert.equal(url.searchParams.get("stage"), stage);
      assert.equal(url.searchParams.has("persona"), false, "no unsupported persona relation implied");
      const carried = new URL(workingContextHref(relatedStageHref(stage), "/personas/cfo-martha?scope=acme&market=0"), "http://localhost");
      assert.equal(carried.searchParams.get("scope"), "all");
      assert.equal(carried.searchParams.get("market"), "1");
    }
  }
  for (const id of ["alignment", "business-case", "decision"] as const) assert.deepEqual(JOURNEY_CONTENT_CROSSWALK[id].stages, []);
  assert.deepEqual(JOURNEY_CONTENT_CROSSWALK.implementation.stages, ["purchase_onboarding", "adoption_use"]);
});

test("a lost save is recognised from the server copy instead of being repeated", async () => {
  const f = fixture();
  const persona = (await f.repository.get("cfo-martha"))!;
  const draft = { ...input(), blockId: null };
  assert.equal(findSavedProposal(persona, draft), null, "nothing saved yet");
  const saved = await f.repository.save(addProposal(persona, draft, "proposal-lost", now), persona.revision);
  // The browser never saw this response; its copy is stale. The fresh copy shows the save landed.
  const found = findSavedProposal(saved, draft);
  assert.equal(found?.id, "proposal-lost");
  assert.equal(findSavedProposal(saved, { ...draft, after: "Different wording" }), null, "a different claim is not a match");
  assert.equal(findSavedProposal(saved, { ...draft, blockId: "block-x" }), null, "a different target is not a match");
  assert.equal(proposalOutcome(saved, "proposal-lost"), "pending");
  const accepted = decideProposal(saved, { revision: saved.revision, proposalId: "proposal-lost", decision: "accepted" }, now);
  assert.equal(proposalOutcome(accepted, "proposal-lost"), "accepted");
  assert.equal(findSavedProposal(accepted, draft), null, "a decided proposal is no longer pending");
  assert.equal(proposalOutcome(accepted, "nope"), "missing");
});

test("only the personas that mention a source are read for its proposals", async () => {
  const f = fixture();
  try {
    const persona = (await f.repository.get("cfo-martha"))!;
    await f.repository.save(addProposal(persona, { ...input(), blockId: null, evidenceId: "ev-listed" } as never, "p-listed", now), persona.revision);
    const hits = await f.repository.listMentioning(JSON.stringify("market:ev-listed"));
    assert.deepEqual(hits.map((item) => item.id), ["cfo-martha"]);
    assert.equal((await f.repository.listMentioning(JSON.stringify("market:ev-other"))).length, 0);
  } finally { f.sqlite.close(); }
});
