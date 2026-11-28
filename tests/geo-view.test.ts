import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { GeoPill, LanguagePill } from "../components/rail/geo-pill";
import { describeAffinity, expandGeoScopes, geoFilterOptions, parseGeoParam } from "../lib/geo-view";
import { resolveAffinity, inferFromText } from "../lib/competitive-intelligence/geo-signals";
import { distinctMarkets, filterUpdates, regulatorsHref, updateMarket } from "../lib/regulators-view";
import { explorationHref } from "../lib/exploration-view";
import type { CiGovernanceUpdate } from "../lib/competitive-intelligence/types";

const now = "2026-11-25T10:00:00.000Z";

test("filter options and scope expansion: eu includes its countries, global does not include everything", () => {
  const options = geoFilterOptions();
  assert.ok(options.regions.some((o) => o.id === "dach") && options.countries.some((o) => o.id === "de"));
  assert.deepEqual(options.states.map((o) => o.id), ["global", "unknown"]);
  const eu = expandGeoScopes(["eu"]);
  assert.ok(eu.includes("de") && eu.includes("dach") && !eu.includes("us"));
  assert.deepEqual(expandGeoScopes(["global"]), ["global"]);
  assert.deepEqual(expandGeoScopes(["unknown"]), []);
  assert.deepEqual(parseGeoParam("eu,zz,unknown"), ["eu", "unknown"]);
});

test("descriptions never present a weak or conflicting reading as fact", () => {
  const strong = describeAffinity(resolveAffinity(inferFromText("Now available in Germany.")));
  assert.deepEqual([strong.label, strong.tone], ["Germany", "info"]);
  const weak = describeAffinity(resolveAffinity([{ marketId: "fi", relation: "targets", cue: "ai_relation", strength: "weak" }]));
  assert.ok(weak.label.startsWith("Possibly "), weak.label);
  assert.match(weak.hint, /weak hint/);
  const mixed = describeAffinity({ status: "conflicting", markets: ["de", "fr"], strength: "strong", cues: ["locale_path", "explicit_statement"] });
  assert.equal(mixed.tone, "warning");
  assert.equal(describeAffinity({ status: "unknown", markets: [], strength: null, cues: [] }).label, "Market not identified");
});

test("pills render a market with its reason, and nothing when unknown or English", () => {
  const html = renderToStaticMarkup(createElement(GeoPill, { resolved: resolveAffinity(inferFromText("Now available in Germany.")) }));
  assert.match(html, /Germany/);
  assert.match(html, /title="stated or structural: stated in the text"/);
  assert.equal(renderToStaticMarkup(createElement(GeoPill, { resolved: resolveAffinity([]) })), "");
  assert.equal(renderToStaticMarkup(createElement(GeoPill, { resolved: undefined })), "");
  assert.equal(renderToStaticMarkup(createElement(LanguagePill, { tag: "en" })), "");
  assert.match(renderToStaticMarkup(createElement(LanguagePill, { tag: "de" })), />DE</);
});

const update = (id: string, jurisdiction: string | null): CiGovernanceUpdate => ({
  evidenceId: id, companyId: "reg", companyName: "Reg", title: id, publishedAt: null, retrievedAt: now, originalUrl: null, sourceLabel: null,
  isOfficialSource: true, reviewStatus: "new", impact: null, insightId: null, summary: null, effectiveDate: null, jurisdiction, applicability: null,
  complianceType: null, implications: [], categories: [],
});

test("regulator updates map their free-text jurisdiction to a market and filter by hierarchy", () => {
  const updates = [update("a", "Sweden"), update("b", "EU"), update("c", "Deutschland"), update("d", "Somewhere new"), update("e", null)];
  assert.equal(updateMarket(updates[0]), "se");
  assert.equal(updateMarket(updates[3]), null);
  assert.deepEqual(distinctMarkets(updates).map((m) => m.id), ["eu", "de", "se", "unknown"]);
  assert.deepEqual(filterUpdates(updates, { geo: "eu" }).map((u) => u.evidenceId), ["a", "b", "c"]);
  assert.deepEqual(filterUpdates(updates, { geo: "dach" }).map((u) => u.evidenceId), ["c"]);
  assert.deepEqual(filterUpdates(updates, { geo: "unknown" }).map((u) => u.evidenceId), ["d", "e"]);
  assert.match(regulatorsHref({ geo: "eu" }), /geo=eu/);
  assert.match(explorationHref({ tab: "signals", geo: "eu,de" }), /geo=eu%2Cde/);
  assert.ok(!explorationHref({ tab: "signals" }).includes("geo"));
});

test("listSignals filters by stored targeting affinity, with unknown and rejected handled", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const ci = new D1CompetitiveIntelligenceRepository(db);
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', ?, ?)`).bind(now, now).run();
    for (const id of ["s-de", "s-us", "s-none", "s-rej"]) {
      await db.prepare(`INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, rationale, state, operation_id, scan_id, extraction_version, created_at)
        VALUES (?, 'acme', ?, ?, 2, 80, 'r', 'accepted', NULL, NULL, '1.0.0', ?)`).bind(id, id, id, now).run();
    }
    const aff = (id: string, market: string, state = "proposed") => db.prepare(`INSERT INTO ci_geo_affinities (id, subject_type, subject_id, market_id, relation, cue, strength, origin, state, created_at)
      VALUES (?, 'signal', ?, ?, 'targets', 'explicit_statement', 'strong', 'rule', ?, ?)`).bind(`${id}-${market}`, id, market, state, now).run();
    await aff("s-de", "de"); await aff("s-us", "us"); await aff("s-rej", "de", "rejected");
    const ids = async (filters: Record<string, unknown>) => (await ci.signals.listSignals(filters)).map((s) => s.id).sort();
    assert.deepEqual(await ids({ geoMarkets: expandGeoScopes(["eu"]) }), ["s-de"]);
    assert.deepEqual(await ids({ geoMarkets: expandGeoScopes(["us"]) }), ["s-us"]);
    assert.deepEqual(await ids({ geoUnknown: true }), ["s-none", "s-rej"]);
    assert.deepEqual(await ids({}), ["s-de", "s-none", "s-rej", "s-us"]);
  } finally {
    await mf.dispose();
  }
});
