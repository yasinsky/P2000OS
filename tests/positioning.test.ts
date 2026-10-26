import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import {
  CI_AXIS_SPREAD_THRESHOLD,
  assessCompany,
  signalFingerprint,
  suggestAxisCandidates,
  validatePositioningScores,
  type PositioningAxisDef,
} from "../lib/competitive-intelligence/positioning";
import { PositioningService } from "../lib/competitive-intelligence/positioning-service";
import type { StoredSignal } from "../lib/competitive-intelligence/signals-repository";

const now = new Date("2026-10-21T12:00:00.000Z");
const same = (actual: unknown, expected: unknown, message?: string) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);

function signal(id: string, companyId: string, topic: string | null, claimType: 1 | 2 | 3 | 4 = 2): StoredSignal {
  return {
    id, companyId, companyName: companyId, statement: `Statement ${id}`, claimType, confidence: 60, state: "accepted",
    stagePrior: null, stageAi: null, occurrenceCount: 1, createdAt: now.toISOString(), reviewedAt: null, originalStatement: null,
    relations: topic ? [{ relationType: "taxonomy_term", value: topic, refId: null }] : [], evidence: [],
  };
}

/** Three companies: security-heavy, security-light, and one in between. */
function spreadSignals(): StoredSignal[] {
  const out: StoredSignal[] = [];
  for (const [company, onTopic, other] of [["a", 5, 0], ["b", 2, 6], ["c", 2, 8]] as const) {
    for (let i = 0; i < onTopic; i += 1) out.push(signal(`${company}-t${i}`, company, "security"));
    for (let i = 0; i < other; i += 1) out.push(signal(`${company}-o${i}`, company, "product"));
  }
  return out;
}

const axis = (slug: string): PositioningAxisDef => ({ slug, label: slug, lowLabel: "low", highLabel: "high", rubric: "r", kind: slug.startsWith("topic:") ? "candidate" : "default", optional: false, rubricVersion: "v1" });

test("a topic becomes a candidate axis only when three companies cover it and their emphasis differs by the threshold", () => {
  const result = suggestAxisCandidates(spreadSignals(), now);
  assert.equal(result.status, "ready");
  const security = result.candidates.find((candidate) => candidate.topic === "security");
  assert.ok(security, "security spreads from 100% to 20-25%");
  assert.ok(security.spread >= CI_AXIS_SPREAD_THRESHOLD);
  assert.equal(security.companyCount, 3);
  assert.equal(security.def.slug, "topic:security");
  // Product: b and c cover it heavily, a not at all, so only two companies qualify.
  assert.equal(result.candidates.some((candidate) => candidate.topic === "product"), false);
});

test("identical emphasis, too few companies or price never produce a candidate", () => {
  const even: StoredSignal[] = [];
  for (const company of ["a", "b", "c"]) for (let i = 0; i < 4; i += 1) even.push(signal(`${company}${i}`, company, i < 2 ? "security" : "product"));
  same(suggestAxisCandidates(even, now).candidates, [], "every company shares 50% security: no difference");
  const two = spreadSignals().filter((item) => item.companyId !== "c");
  assert.equal(suggestAxisCandidates(two, now).status, "insufficient");
  const pricing = ["a", "b", "c"].flatMap((company, index) => [signal(`${company}p1`, company, "pricing"), signal(`${company}p2`, company, "pricing"), ...(index ? [signal(`${company}x`, company, "product"), signal(`${company}y`, company, "product")] : [])]);
  assert.equal(suggestAxisCandidates(pricing, now).candidates.some((candidate) => candidate.topic === "pricing"), false, "price is out of scope as an axis");
});

test("a company needs three self-description or third-party signals, and topic axes need two on the topic", () => {
  const few = assessCompany([signal("1", "a", null), signal("2", "a", null), signal("3", "a", null, 1), signal("4", "a", null, 4)], [axis("breadth_of_offering")]);
  assert.equal(few.eligible.length, 2, "facts and opinions do not feed scoring");
  assert.equal(few.axes[0]!.scorable, false);
  const enough = assessCompany([signal("1", "a", "security"), signal("2", "a", null), signal("3", "a", null, 3)], [axis("breadth_of_offering"), axis("topic:security")]);
  assert.equal(enough.axes[0]!.scorable, true);
  assert.equal(enough.axes[1]!.scorable, false, "one signal on the topic");
});

test("scores citing unknown or too few signals, unknown axes and bad numbers are rejected, not repaired", () => {
  const good = { axis: "breadth_of_offering", score: 71.4, confidence: 80, rationale: "  Sells a suite. ", signalIds: ["s1", "s2"] };
  const { scores, rejections } = validatePositioningScores({ scores: [
    good,
    { ...good, axis: "target_buyer_weight", signalIds: ["s1", "invented"] },
    { ...good, axis: "delivery_model", signalIds: ["s1"] },
    { ...good, axis: "not_requested" },
    { ...good, axis: "target_buyer_weight", score: 140 },
    { ...good },
  ] }, ["breadth_of_offering", "target_buyer_weight", "delivery_model"], ["s1", "s2", "s3"]);
  same(scores, [{ axis: "breadth_of_offering", score: 71, confidence: 80, rationale: "Sells a suite.", signalIds: ["s1", "s2"] }]);
  same(rejections.map((item) => item.code), ["UNKNOWN_SIGNAL_ID", "TOO_FEW_CITATIONS", "UNKNOWN_AXIS", "INVALID_SCORE", "DUPLICATE_AXIS"]);
  assert.equal(validatePositioningScores("nope", ["a"], []).rejections[0]!.code, "MALFORMED_SCORE");
});

test("the fingerprint changes when a signal is added or its statement changes, not with order", () => {
  const a = signal("a", "x", null);
  const b = signal("b", "x", null);
  assert.equal(signalFingerprint([a, b]), signalFingerprint([b, a]));
  assert.notEqual(signalFingerprint([a, b]), signalFingerprint([a]));
  assert.notEqual(signalFingerprint([a, b]), signalFingerprint([a, { ...b, statement: "Changed" }]));
});

// --- Real D1 ---------------------------------------------------------------------

async function open(router: unknown) {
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
  const { D1PositioningRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/positioning-repository")>(
    "lib/competitive-intelligence/positioning-repository.ts", { "./repository": { getCiRepository: () => ({}) } },
  );
  const repository = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database);
  const positioning = new D1PositioningRepository(db as unknown as D1Database);
  let counter = 0;
  const id = () => `pid-${++counter}`;
  const service = new PositioningService({ repository, positioning, router: router as never, now: () => now, id });
  const run = (sql: string, ...params: unknown[]) => db.prepare(sql).bind(...params).run();
  const all = async <T,>(sql: string, ...params: unknown[]) => (await db.prepare(sql).bind(...params).all<T>()).results;
  const stamp = now.toISOString();
  for (const [companyId, name, self] of [["us", "Us", 1], ["acme", "Acme", 0], ["bolt", "Bolt", 0]] as const) {
    await run(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self, created_at, updated_at)
      VALUES (?, ?, ?, 'competitor', ?, '[]', '[]', ?, ?, ?)`, companyId, name, companyId, `https://${companyId}.example.com/`, self, stamp, stamp);
  }
  let signalCounter = 0;
  async function addSignals(companyId: string, count: number, claimType = 2) {
    for (let i = 0; i < count; i += 1) {
      const n = ++signalCounter;
      await run(`INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at) VALUES (?, ?, ?, ?, ?, 60, 'accepted', ?)`,
        `${companyId}-s${n}`, companyId, `${companyId} claim ${n}`, `${companyId} claim ${n}`, claimType, stamp);
    }
  }
  return { mf, db, service, positioning, repository, run, all, addSignals };
}

/** A router that places every requested axis at the given score, citing the first two supplied signals. */
function scoringRouter(score: number) {
  return {
    execute: async (request: { input: { axes: Array<{ axis: string }>; signals: Array<{ signalId: string }> } }) => ({
      status: "completed", taskId: "task-1", selectedProviderId: "provider-a", selectedModelId: "model-a",
      output: { scores: request.input.axes.map((item) => ({ axis: item.axis, score, confidence: 70, rationale: "Reads as a suite.", signalIds: request.input.signals.slice(0, 2).map((s) => s.signalId) })) },
    }),
  };
}

async function choose(f: Awaited<ReturnType<typeof open>>, xSlug: string, ySlug: string) {
  return f.service.selectAxes({ xSlug, ySlug, confirmReset: true, mapKey: (await f.repository.getPositioningAxes()).mapKey });
}
const select = (f: Awaited<ReturnType<typeof open>>) => choose(f, "breadth_of_offering", "target_buyer_weight");
async function decide(f: Awaited<ReturnType<typeof open>>, companyId: string, input: Record<string, unknown>) {
  const state = await f.service.state();
  return f.service.decide(companyId, { ...input, mapKey: state.mapKey, proposalIds: state.companies.find((company) => company.id === companyId)?.proposals.filter((proposal) => proposal.state === "proposed").map((proposal) => proposal.id) ?? [] });
}

test("suggesting scores Self and competitors with enough signals, and reports the rest as not enough evidence", async () => {
  const f = await open(scoringRouter(80));
  try {
    await f.addSignals("us", 3);
    await f.addSignals("acme", 4, 3);
    await f.addSignals("bolt", 2);
    await select(f);
    const result = await f.service.suggest();
    assert.equal(result.status, "proposed");
    assert.equal(result.proposed, 4, "Self and Acme on two axes each");
    assert.equal(result.unscorable, 1);
    const state = await f.service.state();
    same(state.companies.map((company) => [company.name, company.proposals.length]), [["Us", 2], ["Acme", 2], ["Bolt", 0]]);
    assert.equal(state.companies.find((company) => company.name === "Bolt")!.axes[0]!.scorable, false);
    assert.equal(state.companies.find((company) => company.name === "Acme")!.proposals[0]!.signals.every((item) => item.claimType === 3), true);
    const placements = await f.all("SELECT * FROM ci_positioning_placements");
    assert.equal(placements.length, 0, "a suggestion is never a placement");
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_operations WHERE operation_type = 'positioning_scoring'"))[0]!.n, 1);
  } finally {
    await f.mf.dispose();
  }
});

test("accepting writes the placement and feedback; adjusting keeps the suggestion; rejecting needs a reason", async () => {
  const f = await open(scoringRouter(62));
  try {
    for (const company of ["us", "acme", "bolt"]) await f.addSignals(company, 3);
    await select(f);
    await f.service.suggest();
    same(await decide(f, "us", { decision: "accept" }), { companyId: "us", state: "accepted", point: { x: 62, y: 62 } });
    same(await f.all("SELECT x, y FROM ci_positioning_placements WHERE company_id = 'us'"), [{ x: 62, y: 62 }]);
    await assert.rejects(() => decide(f, "acme", { decision: "reject" }), /rejection reason/);
    await decide(f, "acme", { decision: "reject", reasonCode: "factually_wrong" });
    same(await f.all("SELECT * FROM ci_positioning_placements WHERE company_id = 'acme'"), [], "rejected suggestions place nothing");
    same(await decide(f, "bolt", { decision: "adjust", x: 20, y: 90 }), { companyId: "bolt", state: "adjusted", point: { x: 20, y: 90 } });
    const kept = await f.all<{ score: number; state: string }>("SELECT score, state FROM ci_positioning_proposals WHERE company_id = 'bolt' ORDER BY axis_slug");
    same(kept, [{ score: 62, state: "adjusted" }, { score: 62, state: "adjusted" }], "the original AI score stays in history");
    await assert.rejects(() => decide(f, "us", { decision: "accept" }), /no pending suggestion/);
    const feedback = await f.all<{ decision: string; entity_type: string; policy_versions_json: string }>("SELECT decision, entity_type, policy_versions_json FROM ci_feedback WHERE entity_type = 'positioning' ORDER BY created_at, id");
    same(feedback.map((row: { decision: string }) => row.decision).sort(), ["accept", "edit", "reject"]);
    assert.match(feedback[0]!.policy_versions_json, /positioning-1\.0\.0/);
  } finally {
    await f.mf.dispose();
  }
});

test("a hand placement survives a new suggestion run, and changed signals mark a suggestion stale", async () => {
  const f = await open(scoringRouter(40));
  try {
    await f.addSignals("acme", 3);
    await select(f);
    await f.repository.savePlacement("acme", 10, 10, now.toISOString());
    await f.service.suggest();
    same(await f.all("SELECT x, y FROM ci_positioning_placements WHERE company_id = 'acme'"), [{ x: 10, y: 10 }]);
    assert.equal((await f.service.state()).companies.find((company) => company.id === "acme")!.proposals[0]!.stale, false);
    await f.addSignals("acme", 4);
    assert.equal((await f.service.state()).companies.find((company) => company.id === "acme")!.proposals[0]!.stale, true);
  } finally {
    await f.mf.dispose();
  }
});

test("with no eligible model nothing is suggested and the run records an honest unresolved state", async () => {
  const f = await open({ execute: async () => ({ status: "unresolved", unresolvedReason: "No eligible model.", failureCode: "NO_MODEL" }) });
  try {
    await f.addSignals("acme", 3);
    await select(f);
    const result = await f.service.suggest();
    assert.equal(result.status, "unresolved");
    assert.equal((await f.all("SELECT * FROM ci_positioning_proposals")).length, 0);
    const [operation] = await f.all<{ state: string }>("SELECT state FROM ci_operations WHERE operation_type = 'positioning_scoring'");
    assert.equal(operation!.state, "unresolved");
    await assert.rejects(() => f.service.suggest().then(() => choose(f, "x", "x")), /two different axes/);
  } finally {
    await f.mf.dispose();
  }
});

test("a topic axis can only be chosen while it is suggested, and choosing it sets the map labels", async () => {
  const f = await open(scoringRouter(50));
  try {
    for (const [company, onTopic, other] of [["us", 5, 0], ["acme", 2, 6], ["bolt", 2, 8]] as const) {
      for (let i = 0; i < onTopic + other; i += 1) {
        const id = `${company}-t${i}`;
        await f.run(`INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at) VALUES (?, ?, ?, ?, 2, 60, 'accepted', ?)`, id, company, id, id, now.toISOString());
        await f.run(`INSERT INTO ci_signal_relations (signal_id, relation_type, value) VALUES (?, 'taxonomy_term', ?)`, id, i < onTopic ? "security" : "product");
      }
    }
    await assert.rejects(() => choose(f, "topic:hiring", "breadth_of_offering"), /not available/);
    await choose(f, "topic:security", "breadth_of_offering");
    const state = await f.service.state();
    assert.equal(state.selection.x?.slug, "topic:security");
    same(await f.all("SELECT x_label AS x, y_label AS y FROM ci_positioning_axes"), [{ x: "Emphasis on security", y: "Breadth of offering" }]);
    // Editing labels by hand returns the map to manual axes.
    await f.repository.savePositioningAxes("Mine", "Yours", now.toISOString());
    assert.equal((await f.service.state()).selection.x, null);
  } finally {
    await f.mf.dispose();
  }
});

test("axis swaps, replacement and return require confirmation and clear all placements, not just the displayed scope", async () => {
  const f = await open(scoringRouter(60));
  try {
    await select(f);
    const original = await f.repository.getPositioningAxes();
    await f.repository.savePlacement("acme", 12, 34, now.toISOString(), original.mapKey);
    await f.repository.savePlacement("bolt", 80, 90, now.toISOString(), original.mapKey);
    await assert.rejects(f.service.selectAxes({ xSlug: "target_buyer_weight", ySlug: "breadth_of_offering", mapKey: original.mapKey }), /Confirm/);
    assert.equal((await f.repository.listPlacements()).length, 2);
    await choose(f, "target_buyer_weight", "breadth_of_offering");
    same(await f.repository.listPlacements(), []);
    await f.repository.savePlacement("acme", 40, 50, now.toISOString());
    await choose(f, "delivery_model", "target_buyer_weight");
    same(await f.repository.listPlacements(), []);
    await select(f);
    assert.notEqual((await f.repository.getPositioningAxes()).mapKey, original.mapKey, "returning to an old pair creates a new revision");
    same(await f.repository.listPlacements(), [], "old positions are not silently restored");
    await assert.rejects(f.repository.savePlacement("acme", 99, 99, now.toISOString(), original.mapKey), /axes changed/);
    await assert.rejects(f.repository.clearPlacement("bolt", original.mapKey), /axes changed/);
    await assert.rejects(f.repository.savePositioningAxes("Old", "Axes", now.toISOString(), original.mapKey), /axes changed/);
    same(await f.repository.listPlacements(), []);
  } finally { await f.mf.dispose(); }
});

test("failed axis writes roll back resets; reselecting unchanged axes preserves placements", async () => {
  const f = await open(scoringRouter(60));
  try {
    await select(f);
    await f.repository.savePlacement("acme", 12, 34, now.toISOString());
    const original = await f.repository.getPositioningAxes();
    await select(f);
    assert.equal((await f.repository.getPositioningAxes()).mapKey, original.mapKey);
    same(await f.repository.listPlacements(), [{ companyId: "acme", x: 12, y: 34 }]);
    await f.run("CREATE TRIGGER refuse_axis_update BEFORE UPDATE ON ci_positioning_axes BEGIN SELECT RAISE(ABORT, 'test save failure'); END");
    await assert.rejects(choose(f, "delivery_model", "target_buyer_weight"), /test save failure/);
    assert.equal((await f.repository.getPositioningAxes()).mapKey, original.mapKey);
    same(await f.repository.listPlacements(), [{ companyId: "acme", x: 12, y: 34 }]);
  } finally { await f.mf.dispose(); }
});

test("scoped assessment, generation and review exclude other companies and invalid scope never invokes a provider", async () => {
  let requests = 0;
  const router = scoringRouter(70);
  const f = await open({ execute: async (input: Parameters<typeof router.execute>[0]) => { requests += 1; return router.execute(input); } });
  try {
    for (const company of ["us", "acme", "bolt"]) await f.addSignals(company, 3);
    await select(f);
    const state = await f.service.state(["acme"]);
    same(state.companies.map((company) => company.id), ["acme"]);
    const result = await f.service.suggest(["acme"], state.mapKey);
    assert.equal(result.proposed, 2);
    assert.equal(requests, 1);
    same((await f.service.state(["bolt"])).companies[0]?.proposals, []);
    same((await f.all<{ company_id: string }>("SELECT DISTINCT company_id FROM ci_positioning_proposals")).map((row: { company_id: string }) => row.company_id), ["acme"]);
    await assert.rejects(f.service.suggest([], state.mapKey), /at least one/);
    await assert.rejects(f.service.suggest(["missing"], state.mapKey), /companies changed/);
    await assert.rejects(f.service.suggest(["bolt"], "old-map"), /axes changed/);
    assert.equal(requests, 1);
  } finally { await f.mf.dispose(); }
});

test("old proposal IDs, changed signals and changed axes cannot accept an unseen or stale point", async () => {
  const f = await open(scoringRouter(65));
  try {
    await f.addSignals("acme", 3);
    await select(f);
    await f.service.suggest(["acme"]);
    const state = await f.service.state(["acme"]);
    const proposalIds = state.companies[0]!.proposals.map((proposal) => proposal.id);
    await assert.rejects(f.service.decide("acme", { decision: "accept", mapKey: state.mapKey, proposalIds: ["unseen"] }), /suggestions changed/);
    await f.addSignals("acme", 1);
    await assert.rejects(f.service.decide("acme", { decision: "accept", mapKey: state.mapKey, proposalIds }), /Signals or rubric changed/);
    same(await f.repository.listPlacements(), []);
    await choose(f, "delivery_model", "target_buyer_weight");
    assert.equal((await f.all<{ n: number }>("SELECT COUNT(*) AS n FROM ci_positioning_proposals WHERE state = 'proposed'"))[0]?.n, 0);
    await assert.rejects(f.service.decide("acme", { decision: "accept", mapKey: state.mapKey, proposalIds }), /axes changed/);
    await f.repository.savePositioningAxes("Manual reach", "Manual depth", now.toISOString());
    const manual = await f.service.state(["acme"]);
    assert.equal(manual.selection.x, null);
    assert.equal(manual.selection.y, null);
    await assert.rejects(f.service.suggest(["acme"], manual.mapKey), /Choose the two axes/);
  } finally { await f.mf.dispose(); }
});

test("review and placement are atomic and competing decisions cannot overwrite a saved point", async () => {
  const f = await open(scoringRouter(65));
  try {
    await f.addSignals("acme", 3);
    await select(f);
    await f.service.suggest(["acme"]);
    const state = await f.service.state(["acme"]);
    const ids = state.companies[0]!.proposals.map((proposal) => proposal.id);
    await f.run("CREATE TRIGGER refuse_proposal_review BEFORE UPDATE ON ci_positioning_proposals BEGIN SELECT RAISE(ABORT, 'test review failure'); END");
    await assert.rejects(decide(f, "acme", { decision: "accept" }), /test review failure/);
    same(await f.repository.listPlacements(), []);
    assert.ok((await f.service.state(["acme"])).companies[0]!.proposals.every((proposal) => proposal.state === "proposed"));
    await f.run("DROP TRIGGER refuse_proposal_review");
    await f.run("CREATE TRIGGER refuse_review_feedback BEFORE INSERT ON ci_feedback BEGIN SELECT RAISE(ABORT, 'test feedback failure'); END");
    await assert.rejects(decide(f, "acme", { decision: "accept" }), /test feedback failure/);
    same(await f.repository.listPlacements(), []);
    assert.ok((await f.service.state(["acme"])).companies[0]!.proposals.every((proposal) => proposal.state === "proposed"));
    await f.run("DROP TRIGGER refuse_review_feedback");
    await decide(f, "acme", { decision: "adjust", x: 20, y: 30 });
    await assert.rejects(f.positioning.applyDecision({ companyId: "acme", ids, mapKey: state.mapKey, point: { x: 99, y: 99 }, state: "accepted", rejectionReason: null, reviewedAt: now.toISOString() }), /pending suggestions changed/);
    same(await f.repository.listPlacements(), [{ companyId: "acme", x: 20, y: 30 }]);
  } finally { await f.mf.dispose(); }
});

test("a partial suggestion cannot be accepted but supports explicit numeric adjustment", async () => {
  const f = await open(scoringRouter(65));
  try {
    await f.addSignals("acme", 3);
    await select(f);
    await f.service.suggest(["acme"]);
    await f.run("DELETE FROM ci_positioning_proposals WHERE axis_slug = 'target_buyer_weight'");
    await assert.rejects(decide(f, "acme", { decision: "accept" }), /Both axes need a suggestion/);
    same(await f.repository.listPlacements(), []);
    await decide(f, "acme", { decision: "adjust", x: 24, y: 68 });
    same(await f.repository.listPlacements(), [{ companyId: "acme", x: 24, y: 68 }]);
    const feedback = await f.all<{ decision: string }>("SELECT decision FROM ci_feedback WHERE entity_type = 'positioning'");
    same(feedback.map((row: { decision: string }) => row.decision), ["edit"]);
  } finally { await f.mf.dispose(); }
});

test("an in-flight scoring result cannot enter the map after the axes change", async () => {
  let changeAxes: () => Promise<unknown> = async () => {};
  const router = scoringRouter(65);
  const f = await open({ execute: async (input: Parameters<typeof router.execute>[0]) => { await changeAxes(); return router.execute(input); } });
  try {
    await f.addSignals("acme", 3);
    await select(f);
    changeAxes = () => choose(f, "delivery_model", "target_buyer_weight");
    const result = await f.service.suggest(["acme"]);
    assert.equal(result.status, "unresolved");
    same(await f.all("SELECT id FROM ci_positioning_proposals"), []);
    same(await f.repository.listPlacements(), []);
    assert.equal((await f.all<{ state: string }>("SELECT state FROM ci_operations WHERE operation_type = 'positioning_scoring'"))[0]?.state, "unresolved");
  } finally { await f.mf.dispose(); }
});
