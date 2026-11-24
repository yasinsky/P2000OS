import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { isMatchableName, matchEntities, normalizeEntityName, type MatchEntity } from "../lib/competitive-intelligence/entity-match";
import { validatePartnerCandidates, type PartnerStatement } from "../lib/competitive-intelligence/partner-candidates";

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

const entities: MatchEntity[] = [
  { kind: "product", id: "acme.com/products/atlas", name: "Atlas" },
  { kind: "product", id: "acme.com/products/annual-reporting", name: "Annual reporting" },
  { kind: "partner", id: "p-hg", name: "Hg Capital" },
  { kind: "partner", id: "p-arkk", name: "ARKK Solutions Ltd" },
];

test("names are matched as whole words, case-insensitively, and the text as written is returned", () => {
  const hits = matchEntities("Acme formed a strategic investment partnership with HG capital in 2022, and shipped Atlas 4.", entities);
  assert.deepEqual(hits.map((hit) => [hit.id, hit.matchedText]), [["acme.com/products/atlas", "Atlas"], ["p-hg", "HG capital"]]);
  assert.deepEqual(matchEntities("The atlases of the world", entities), [], "a longer word is not a match");
  assert.equal(matchEntities("Partnership with ARKK Solutions to streamline UKSEF", entities)[0]?.id, "p-arkk", "a company form on the name is ignored");
});

test("a single-word name must be written as a name; an ordinary word of the same spelling is not a link", () => {
  const words: MatchEntity[] = [{ kind: "product", id: "p-processes", name: "Processes" }, { kind: "product", id: "p-wdata", name: "Wdata" }];
  assert.deepEqual(matchEntities("Agents tailored to their processes and banking teams.", words), []);
  assert.deepEqual(matchEntities("Processes are mapped. Teams use Wdata for reporting.", words).map((hit) => hit.id), ["p-wdata"], "a capital at the start of a sentence says nothing");
  assert.equal(isMatchableName("16614408 minneola tangelo each"), false, "a catalogue number is not a product name");
  assert.deepEqual(matchEntities("Kanton announced a partnership.", [{ kind: "partner", id: "p-kanton", name: "Kanton" }]).map((hit) => hit.id), ["p-kanton"], "an accepted partner name may start a sentence");
});

test("names too generic to identify anything never match", () => {
  assert.equal(isMatchableName("Annual reporting"), false);
  assert.equal(isMatchableName("AI assisted reporting"), false);
  assert.equal(isMatchableName("Platform"), false);
  assert.equal(isMatchableName("Hg"), false, "too short on its own");
  assert.equal(isMatchableName("KPN"), true, "a three-letter acronym in capitals is a name");
  assert.equal(isMatchableName("SAP"), true);
  assert.equal(isMatchableName("kpn"), false, "but three lower-case letters are not");
  assert.equal(isMatchableName("ESG"), false, "and a generic acronym still is not");
  assert.equal(isMatchableName("Atlas"), true);
  assert.equal(isMatchableName("Hg Capital"), true);
  assert.deepEqual(matchEntities("Our annual reporting platform", entities), []);
  assert.equal(normalizeEntityName("ARKK Solutions Ltd."), "arkk solutions");
});

const statements: PartnerStatement[] = [
  { type: "knowledge_item", id: "k1", companyId: "acme", companyName: "Acme", text: "Acme announced a strategic partnership with ARKK Solutions to streamline UKSEF reporting." },
  { type: "knowledge_item", id: "k2", companyId: "acme", companyName: "Acme", text: "Acme formed an investment partnership with Hg Capital in 2022." },
];
const proposal = (over: Record<string, unknown>) => ({ name: "ARKK Solutions", relationship: "partner", statementType: "knowledge_item", statementId: "k1", confidence: 90, rationale: "r", ...over });

test("a proposed partner must appear in the statement it is attributed to; nothing is repaired", () => {
  const result = validatePartnerCandidates([
    proposal({}),
    proposal({ name: "Globex" }),
    proposal({ statementId: "k404" }),
    proposal({ name: "Acme" }),
    proposal({ relationship: "friend" }),
    proposal({ confidence: 140 }),
    proposal({ name: "Platform" }),
    proposal({ name: "Hg Capital", statementId: "k2" }),
    proposal({ name: "arkk solutions ltd" }),
    "nonsense",
  ], { statements, known: new Map() });
  assert.deepEqual(result.candidates.map((candidate) => [candidate.name, candidate.normalizedName, candidate.statementId]), [["ARKK Solutions", "arkk solutions", "k1"], ["Hg Capital", "hg capital", "k2"]]);
  assert.deepEqual(result.rejected.map((item) => item.code), [
    "NAME_NOT_IN_STATEMENT", "UNKNOWN_STATEMENT", "IS_THE_COMPANY", "UNKNOWN_RELATIONSHIP", "INVALID_CONFIDENCE", "INVALID_NAME", "DUPLICATE", "INVALID_CANDIDATE",
  ]);
  const again = validatePartnerCandidates([proposal({})], { statements, known: new Map([["acme", new Set(["arkk solutions"])]]) });
  assert.deepEqual(again.rejected.map((item) => item.code), ["ALREADY_KNOWN"], "a name on record, even a rejected one, is not proposed again");
});

test("partners are proposed, decided once by a person, and links are replaced without touching manual ones", async () => {
  const f = await open();
  try {
    const store = f.ci.entities;
    const { candidates } = validatePartnerCandidates([proposal({}), proposal({ name: "Hg Capital", statementId: "k2" })], { statements, known: new Map() });
    let counter = 0;
    const id = () => `p${++counter}`;
    assert.equal(await store.proposePartners(candidates, id, now), 2);
    assert.equal(await store.proposePartners(candidates, id, now), 0, "re-proposing the same names adds nothing");
    assert.deepEqual(await store.listPartners("acme"), [], "a proposal is not a partner until accepted");
    assert.equal((await store.listPartners("acme", ["proposed"])).length, 2);
    assert.equal(await store.decidePartner("p1", "accepted", now), true);
    assert.equal(await store.decidePartner("p1", "rejected", now), false, "only a proposal can be decided");
    assert.equal(await store.decidePartner("p2", "rejected", now), true);
    assert.deepEqual((await store.listPartners("acme")).map((partner) => [partner.name, partner.state]), [["ARKK Solutions", "accepted"]]);
    assert.deepEqual([...(await store.knownPartnerNames(["acme"])).get("acme")!].sort(), ["arkk solutions", "hg capital"], "a rejected name stays known");

    const subject = { type: "signal" as const, id: "s1" };
    await store.replaceRuleLinks(subject, matchEntities("Tangelo teamed up with ARKK Solutions and shipped Atlas", [...entities, { kind: "partner", id: "p1", name: "ARKK Solutions" }]), now);
    await f.db.prepare("INSERT INTO ci_entity_links (subject_type, subject_id, entity_kind, entity_id, entity_name, origin, created_at) VALUES ('signal','s1','product','manual-1','Hand linked','manual',?)").bind(now).run();
    await store.replaceRuleLinks(subject, matchEntities("Only Atlas now", entities), now);
    const links = await store.listLinks("signal", ["s1"]);
    assert.deepEqual(links.map((link) => [link.entityKind, link.entityName, link.origin]).sort(), [["product", "Atlas", "rule"], ["product", "Hand linked", "manual"]]);
  } finally { await f.mf.dispose(); }
});

test("tracked regulations match by acronym or spelled-out name, with acronyms only in capitals", () => {
  const regs: MatchEntity[] = [
    { kind: "regulation", id: "csrd", name: "CSRD", aliases: ["Corporate Sustainability Reporting Directive"] },
    { kind: "regulation", id: "mar", name: "MAR" },
    { kind: "regulation", id: "dk-gaap", name: "DK-GAAP" },
    { kind: "regulation", id: "article-8", name: "Article 8" },
  ];
  const names = (text: string) => matchEntities(text, regs).map((match) => `${match.id}=${match.matchedText}`).sort();
  assert.deepEqual(names("The platform supports CSRD, DK-GAAP and ESEF."), ["csrd=CSRD", "dk-gaap=DK-GAAP"]);
  assert.deepEqual(names("Built for the corporate sustainability reporting directive."), ["csrd=corporate sustainability reporting directive"]);
  assert.deepEqual(names("Maps content to the Article 8 taxonomy."), ["article-8=Article 8"]);
  assert.deepEqual(names("We mar nothing; the mar is fine."), [], "an acronym in lower case is an ordinary word");
  assert.deepEqual(names("MAR reporting is supported."), ["mar=MAR"]);
});
