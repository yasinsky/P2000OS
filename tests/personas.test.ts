import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { addProposal, createPersonaSchema, decideProposal, makePersona, matchesPersona, proposalSchema, sharedKnowledge } from "../lib/personas/knowledge";
import { PersonaRepository } from "../lib/personas/repository";
import { readPersonaRequest } from "../lib/personas/http";
import { JOURNEY_STAGES } from "../lib/personas/types";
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
