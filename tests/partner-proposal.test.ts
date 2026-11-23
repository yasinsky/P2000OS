import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { runPartnerProposal } from "../lib/competitive-intelligence/partner-proposal";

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

async function addEvent(f: Fixture, id: string, type: string, description: string, state = "accepted") {
  await f.db.prepare("INSERT INTO ci_events (id, company_id, event_date, event_type, description, state, origin, created_at) VALUES (?, 'acme', '2026-10-01', ?, ?, ?, 'extracted', ?)").bind(id, type, description, state, now).run();
}

function fakeRouter(output: unknown, status = "completed") {
  const calls: unknown[] = [];
  const router = {
    execute: async (request: unknown) => { calls.push(request); return { status, output, selectedProviderId: "p", selectedModelId: "m", unresolvedReason: status === "completed" ? undefined : "No model could answer." }; },
  };
  return { router: router as never, calls };
}

// One counter for the whole file, so a second run in a test never reuses an id from the first.
let counter = 0;
const deps = (f: Fixture, router: unknown) => ({
  store: f.ci.entities, getCompany: (id: string) => f.ci.getCompany(id), router: router as never, now: () => new Date(now), id: () => `id-${++counter}`,
});

test("statements are read, names are checked against the text, and valid ones are stored as proposals only", async () => {
  const f = await open();
  try {
    await addEvent(f, "ev1", "partnership", "Acme announced a partnership with ARKK Solutions; clients include KPN.");
    await addEvent(f, "ev2", "funding", "Acme raised a round led by Hg Capital.");
    await addEvent(f, "ev3", "release", "Acme shipped version 4 with Globex.");
    await addEvent(f, "ev4", "partnership", "Acme and Initech announced a partnership.", "proposed");
    const { router, calls } = fakeRouter({ partners: [
      { name: "ARKK Solutions", relationship: "partner", statementType: "event", statementId: "ev1", confidence: 92, rationale: "Named partner." },
      { name: "Hg Capital", relationship: "investor", statementType: "event", statementId: "ev2", confidence: 88, rationale: "Led the round." },
      { name: "Globex", relationship: "partner", statementType: "event", statementId: "ev3", confidence: 70, rationale: "From a release, not read." },
      { name: "Umbrella", relationship: "partner", statementType: "event", statementId: "ev1", confidence: 60, rationale: "Invented." },
    ] });
    const result = await runPartnerProposal("acme", deps(f, router));
    assert.equal(result.status, "proposed");
    assert.equal(result.statementsRead, 2, "only accepted partnership, acquisition and funding events are read");
    assert.equal(result.proposed, 2);
    assert.deepEqual(result.rejected.map((item) => [item.name, item.code]).sort(), [["Globex", "UNKNOWN_STATEMENT"], ["Umbrella", "NAME_NOT_IN_STATEMENT"]]);
    const sent = (calls[0] as { input: { statements: Array<{ statementId: string }> } }).input.statements.map((item) => item.statementId).sort();
    assert.deepEqual(sent, ["ev1", "ev2"]);
    assert.deepEqual((await f.ci.entities.listPartners("acme")).map((partner) => partner.name), [], "a proposal is not a partner");
    assert.deepEqual((await f.ci.entities.listPartners("acme", ["proposed"])).map((partner) => [partner.name, partner.relationship, partner.statementId]).sort(), [["ARKK Solutions", "partner", "ev1"], ["Hg Capital", "investor", "ev2"]]);

    // A second run reads the statements again (one can name several organisations) but adds nothing for names on record.
    const again = fakeRouter({ partners: [
      { name: "ARKK Solutions", relationship: "partner", statementType: "event", statementId: "ev1", confidence: 92, rationale: "Named partner." },
      { name: "KPN", relationship: "customer", statementType: "event", statementId: "ev1", confidence: 85, rationale: "Missed the first time." },
    ] });
    const second = await runPartnerProposal("acme", deps(f, again.router));
    assert.deepEqual([second.statementsRead, second.proposed, second.rejected.map((item) => [item.name, item.code])], [2, 1, [["ARKK Solutions", "ALREADY_KNOWN"]]]);
  } finally { await f.mf.dispose(); }
});

test("a missing model or a failed task proposes nothing and says why; an empty answer is a valid answer", async () => {
  const f = await open();
  try {
    await addEvent(f, "ev1", "partnership", "Acme announced a partnership with ARKK Solutions.");
    const none = await runPartnerProposal("acme", { ...deps(f, null), router: null });
    assert.deepEqual([none.status, none.proposed], ["unresolved", 0]);
    assert.match(none.reason ?? "", /No eligible AI model/);
    const failed = await runPartnerProposal("acme", deps(f, fakeRouter(null, "unresolved").router));
    assert.deepEqual([failed.status, failed.reason], ["unresolved", "No model could answer."]);
    const empty = await runPartnerProposal("acme", deps(f, fakeRouter({ partners: [] }).router));
    assert.deepEqual([empty.status, empty.proposed, empty.statementsRead], ["proposed", 0, 1]);
    assert.equal((await f.ci.entities.listPartners("acme", ["proposed", "accepted", "rejected"])).length, 0);
  } finally { await f.mf.dispose(); }
});

test("an archived or unknown company is refused", async () => {
  const f = await open();
  try {
    await f.db.prepare("UPDATE ci_companies SET status = 'archived' WHERE id = 'acme'").run();
    await assert.rejects(() => runPartnerProposal("acme", deps(f, fakeRouter({ partners: [] }).router)), /read-only/);
    await assert.rejects(() => runPartnerProposal("nobody", deps(f, fakeRouter({ partners: [] }).router)), /Company not found/);
  } finally { await f.mf.dispose(); }
});
