import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { runRegulationProposal, validateRegulationProposals } from "../lib/competitive-intelligence/regulation-proposal";

const now = "2026-11-23T10:00:00.000Z";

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
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(now, now).run();
  const all = async <T,>(sql: string, ...params: unknown[]): Promise<T[]> => (await db.prepare(sql).bind(...params).all<T>()).results as T[];
  return { mf, db, ci, all };
}

type Fixture = Awaited<ReturnType<typeof open>>;

async function addSignal(f: Fixture, id: string, text: string, topic: string | null = null, state = "accepted") {
  await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'acme', ?, ?, 1, ?, ?)").bind(id, text, id, state, now).run();
  if (topic) await f.db.prepare("INSERT INTO ci_signal_relations (signal_id, relation_type, value) VALUES (?, 'taxonomy_term', ?)").bind(id, topic).run();
}

function fakeRouter(output: unknown, status = "completed") {
  const calls: unknown[] = [];
  const router = {
    execute: async (request: unknown) => { calls.push(request); return { status, output, selectedProviderId: "p", selectedModelId: "m", unresolvedReason: status === "completed" ? undefined : "No model could answer." }; },
  };
  return { router: router as never, calls };
}

let counter = 0;
const deps = (f: Fixture, router: unknown) => ({ store: f.ci.entities, router: router as never, now: () => new Date(now), id: () => `id-${++counter}` });

const statements = [
  { type: "signal" as const, id: "s1", companyId: "acme", companyName: "Acme", text: "Acme files with the PRH and supports DK-GAAP and ISAE 3402 assurance." },
  { type: "signal" as const, id: "s2", companyId: "acme", companyName: "Acme", text: "Acme is compliant with CSRD." },
];
const item = (over: Record<string, unknown>) => ({ name: "ISAE 3402", category: "regulation", statementType: "signal", statementId: "s1", confidence: 80, rationale: "Named.", ...over });

test("a proposed name must appear in the statement it cites, be new, and not be the company", () => {
  const { proposals, rejected } = validateRegulationProposals([
    item({}),
    item({ name: "Umbrella Directive" }),
    item({ name: "Acme" }),
    item({ name: "CSRD", statementId: "s2" }),
    item({ name: "DK-GAAP" }),
    item({ name: "PRH", statementId: "nope" }),
    item({ name: "ISAE 3402" }),
    item({ name: "ISAE 3402", confidence: 400 }),
  ], { statements, decided: new Set(["dk-gaap"]) });
  assert.deepEqual(proposals.map((proposal) => [proposal.slug, proposal.companyId, proposal.statementId]), [["isae-3402", "acme", "s1"]]);
  assert.deepEqual(rejected.map((entry) => [entry.name, entry.code]), [
    ["Umbrella Directive", "NAME_NOT_IN_STATEMENT"], ["Acme", "IS_THE_COMPANY"], ["CSRD", "ALREADY_CANDIDATE"], ["DK-GAAP", "ALREADY_DECIDED"],
    ["PRH", "UNKNOWN_STATEMENT"], ["ISAE 3402", "DUPLICATE"], ["ISAE 3402", "INVALID_CONFIDENCE"],
  ]);
});

test("statements about compliance are read, valid names are stored as proposals only, and a decided name is not proposed again", async () => {
  const f = await open();
  try {
    await addSignal(f, "s1", statements[0].text, "compliance");
    await addSignal(f, "s2", statements[1].text);
    await addSignal(f, "s3", "Acme opened a new office in Oslo.", "positioning");
    await addSignal(f, "s4", "A rejected claim about ISO 27001 compliance.", "compliance", "rejected");
    const { router, calls } = fakeRouter({ regulations: [
      item({}),
      item({ name: "PRH" }),
      item({ name: "Invented Act" }),
    ] });
    const result = await runRegulationProposal(deps(f, router));
    assert.equal(result.status, "proposed");
    assert.equal(result.statementsRead, 2, "only accepted statements about compliance or standards are read");
    assert.equal(result.proposed, 2);
    assert.deepEqual(result.rejected.map((entry) => [entry.name, entry.code]), [["Invented Act", "NAME_NOT_IN_STATEMENT"]]);
    const sent = (calls[0] as { input: { statements: Array<{ statementId: string }> } }).input.statements.map((entry) => entry.statementId).sort();
    assert.deepEqual(sent, ["s1", "s2"]);
    const request = calls[0] as { qualityTier: string; maxCostUsd: number };
    assert.deepEqual([request.qualityTier, request.maxCostUsd], ["high", 0.05], "a long read needs the tier with room to finish, and the cost stays capped");
    assert.deepEqual((await f.all<{ slug: string }>("SELECT slug FROM ci_regulations")).length, 0, "a proposal is not a tracked regulation");
    assert.deepEqual((await f.ci.entities.listRegulationProposals(new Set())).map((entry) => entry.name).sort(), ["ISAE 3402", "PRH"]);
    assert.deepEqual((await f.ci.entities.listRegulationProposals(new Set(["prh"]))).map((entry) => entry.name), ["ISAE 3402"], "a decided name drops out of the list");

    await f.ci.decideRegulation("prh", "PRH", "ignored", now);
    const again = await runRegulationProposal(deps(f, fakeRouter({ regulations: [item({}), item({ name: "PRH" })] }).router));
    assert.deepEqual([again.proposed, again.rejected.map((entry) => [entry.name, entry.code])], [0, [["PRH", "ALREADY_DECIDED"]]]);
  } finally { await f.mf.dispose(); }
});

test("with nothing to read or no model, no call is made and the reason says so", async () => {
  const f = await open();
  try {
    const quiet = fakeRouter({ regulations: [] });
    assert.equal((await runRegulationProposal(deps(f, quiet.router))).status, "nothing_to_read");
    assert.equal(quiet.calls.length, 0);
    await addSignal(f, "s1", statements[0].text, "compliance");
    const none = await runRegulationProposal({ ...deps(f, null) });
    assert.deepEqual([none.status, none.proposed], ["unresolved", 0]);
    const failed = await runRegulationProposal(deps(f, fakeRouter(null, "failed").router));
    assert.deepEqual([failed.status, failed.reason], ["unresolved", "No model could answer."]);
  } finally { await f.mf.dispose(); }
});

test("a name is sorted as a regulation or a format, and a reworded known name is folded into it", () => {
  const text = [
    { type: "signal" as const, id: "f1", companyId: "acme", companyName: "Acme", text: "Acme publishes Inline XBRL (XHTML) and CSV, supports Article 8 taxonomies, the VSME standard and EFRAG's VSME Standard, and files to the KVK." },
  ];
  const { proposals, rejected } = validateRegulationProposals([
    item({ name: "CSV", category: "format", statementId: "f1" }),
    item({ name: "Article 8 taxonomies", statementId: "f1" }),
    item({ name: "VSME standard", category: "regulation", statementId: "f1" }),
    item({ name: "EFRAG's VSME Standard", category: "regulation", statementId: "f1" }),
    item({ name: "Inline XBRL (XHTML)", category: "format", statementId: "f1" }),
    item({ name: "Made up", category: "other", statementId: "f1" }),
  ], { statements: text, decided: new Set(), knownNames: ["Article 8", "XHTML"] });
  assert.deepEqual(proposals.map((proposal) => [proposal.name, proposal.kind]), [["CSV", "format"], ["VSME standard", "regulation"]]);
  assert.deepEqual(rejected.map((entry) => [entry.name, entry.code]).sort(), [
    ["Article 8 taxonomies", "VARIANT_OF_KNOWN"], ["EFRAG's VSME Standard", "VARIANT_OF_KNOWN"], ["Inline XBRL (XHTML)", "VARIANT_OF_KNOWN"], ["Made up", "NAME_NOT_IN_STATEMENT"],
  ]);
});

test("the model is told the names already on record and a proposed format is stored as a format", async () => {
  const f = await open();
  try {
    await addSignal(f, "s1", "Acme publishes reports as PDF and files in the ESAP format.", "compliance");
    await f.ci.decideRegulation("csrd", "CSRD", "tracked", now);
    const { router, calls } = fakeRouter({ regulations: [
      item({ name: "ESAP", statementId: "s1", category: "taxonomy" }),
    ] });
    const result = await runRegulationProposal(deps(f, router));
    assert.equal(result.proposed, 1);
    const sent = (calls[0] as { input: { knownNames: string[] } }).input.knownNames;
    assert.ok(sent.includes("CSRD") && sent.includes("iXBRL") && sent.includes("KVK"));
    assert.deepEqual((await f.ci.entities.listRegulationProposals(new Set())).map((entry) => [entry.name, entry.kind]), [["ESAP", "regulation"]]);
  } finally { await f.mf.dispose(); }
});

test("formats and the Dutch KVK taxonomy are found by pattern, with their kind", async () => {
  const { findRegulations } = await import("../lib/competitive-intelligence/regulation-candidates");
  const found = findRegulations("Files with the KVK as Inline XBRL (XHTML) and PDF; iXBRL tagging.");
  assert.deepEqual(found.map((entry) => [entry.slug, entry.kind]).sort(), [["ixbrl", "format"], ["kvk", "regulation"], ["pdf", "format"], ["xhtml", "format"]].sort());
});

test("a certification category is kept as a certification", () => {
  const text = [{ type: "signal" as const, id: "c1", companyId: "acme", companyName: "Acme", text: "Acme holds an ISAE 3402 report." }];
  const { proposals } = validateRegulationProposals([item({ name: "ISAE 3402", category: "certification", statementId: "c1" })], { statements: text, decided: new Set() });
  assert.deepEqual(proposals.map((proposal) => [proposal.name, proposal.kind]), [["ISAE 3402", "certification"]]);
});
