import assert from "node:assert/strict";
import test from "node:test";
import { ancestors, findMarketMentions, isWithin, minimalCover, overlaps, resolveMarketName, CI_MARKETS, getMarket } from "../lib/competitive-intelligence/markets";
import { inferAffinities, inferFromText, inferFromUrl, matchesGeoFilter, resolveAffinity, fromGeographyRelation } from "../lib/competitive-intelligence/geo-signals";
import { readFileSync } from "node:fs";
import { CI_GEO_CUES, CI_GEO_RELATIONS, CI_GEO_STRENGTHS } from "../lib/competitive-intelligence/geo-signals";
import { detectLanguage, needsTranslation, normalizeLanguage, resolveLanguage } from "../lib/competitive-intelligence/languages";

test("market tree is closed and rolls up to global", () => {
  for (const m of CI_MARKETS) {
    for (const p of m.parents) assert.ok(getMarket(p), `${m.id} parent ${p} exists`);
    if (m.id !== "global") assert.ok(ancestors(m.id).includes("global"), `${m.id} reaches global`);
  }
  assert.ok(isWithin("de", "eu") && isWithin("de", "dach") && isWithin("de", "global"));
  assert.ok(overlaps("eu", "de") && !overlaps("de", "fr"));
  assert.deepEqual(minimalCover(["de", "eu", "fr"]), ["eu"]);
});

test("names resolve across languages; short tokens need capitals", () => {
  assert.equal(resolveMarketName("Deutschland"), "de");
  assert.equal(resolveMarketName("UK"), "gb");
  assert.equal(resolveMarketName("fr"), "fr");
  assert.equal(resolveMarketName("Atlantis"), null);
  assert.deepEqual(findMarketMentions("we sell it in the market, no worries").map((m) => m.marketId), []);
  assert.ok(findMarketMentions("Rolled out across the UK and Germany").map((m) => m.marketId).sort().join() === "de,gb");
});

test("url cues: locale path and ccTLD are strong, bare language path is not a market", () => {
  assert.equal(inferFromUrl("https://acme.com/de-de/pricing")[0].marketId, "de");
  assert.equal(inferFromUrl("https://acme.co.uk/news")[0].marketId, "gb");
  assert.deepEqual(inferFromUrl("https://acme.com/de/pricing"), []);
  assert.deepEqual(inferFromUrl("https://acme.io/blog"), []);
  assert.deepEqual(inferFromUrl("not a url"), []);
});

test("text cues: explicit target is strong, office is not a target, spelling is weak", () => {
  const explicit = inferFromText("Now available in Germany and Austria.");
  assert.deepEqual(explicit.map((c) => [c.marketId, c.relation, c.strength]).sort(), [["at", "targets", "strong"], ["de", "targets", "strong"]]);
  const office = inferFromText("We opened a new office in Berlin.");
  assert.deepEqual(office.filter((c) => c.relation === "targets"), []);
  const spelling = inferFromText("Our organisation values colour.");
  assert.ok(spelling.length && spelling.every((c) => c.cue === "spelling" && c.strength === "weak"));
  assert.deepEqual(inferFromText("organisation and organization"), []);
  assert.equal(inferFromText("Join the webinar at 10am CET", { contentKind: "event" })[0].strength, "moderate");
  assert.equal(inferFromText("Written at 10am CET").find((c) => c.cue === "timezone")?.strength, "weak");
  assert.deepEqual(inferFromText("Price $99 per seat"), []);
  assert.equal(inferFromText("Available worldwide")[0].marketId, "global");
});

test("resolution: unknown is not global; prior never corroborates; weak cues do not conflict", () => {
  assert.equal(resolveAffinity([]).status, "unknown");
  const prior = inferAffinities({ text: "Plain text.", companyMarkets: ["de"], companyName: "Acme" });
  assert.deepEqual(prior.map((c) => c.relation), ["operates_in"]);
  assert.equal(resolveAffinity(prior).status, "unknown");
  const spellingOnly = resolveAffinity(inferFromText("organisation colour").map((c) => ({ ...c })));
  assert.equal(spellingOnly.status, "unknown", "British-style spelling alone does not name a market");
  assert.equal(resolveAffinity(inferFromText("analyze the color").map((c) => ({ ...c }))).status, "unknown");
});

test("resolution: spelling backs a market another cue names, and does not widen it", () => {
  const rows = [
    ...inferFromText("organisation colour").map((c) => ({ ...c })),
    { marketId: "fi", relation: "targets" as const, cue: "ai_relation" as const, strength: "weak" as const },
  ];
  const r = resolveAffinity(rows);
  assert.deepEqual(r.markets, ["fi"]);
  const gb = resolveAffinity([...rows, { marketId: "gb", relation: "targets" as const, cue: "ai_relation" as const, strength: "weak" as const }]);
  assert.deepEqual(gb.markets.sort(), ["fi", "gb"]);
  const located = resolveAffinity(inferAffinities({ text: "We love our colour palette.", url: "https://acme.com/en-gb/news" }));
  assert.deepEqual(located.markets, ["gb"]);
  assert.equal(located.strength, "strong");
});

test("resolution: two independent moderate cues corroborate to strong", () => {
  const rows = [
    { marketId: "gb", relation: "targets" as const, cue: "currency" as const, strength: "moderate" as const },
    { marketId: "gb", relation: "targets" as const, cue: "timezone" as const, strength: "moderate" as const },
  ];
  const r = resolveAffinity(rows);
  assert.equal(r.strength, "strong");
});

test("resolution: different strong cues for non-overlapping markets conflict; one statement listing two does not", () => {
  const conflict = resolveAffinity(inferAffinities({ text: "Now available in France.", url: "https://acme.com/de-de/news" }));
  assert.equal(conflict.status, "conflicting");
  const multi = resolveAffinity(inferFromText("Now available in Germany and France."));
  assert.equal(multi.status, "targeted");
  assert.deepEqual(multi.markets.sort(), ["de", "fr"]);
});

test("regulation territory is strong; manual decisions win and rejections remove", () => {
  const reg = resolveAffinity(inferAffinities({ text: "x", regulations: [{ name: "GDPR", territories: ["eu"] }], companyMarkets: ["us"] }));
  assert.deepEqual([reg.status, reg.markets, reg.strength], ["targeted", ["eu"], "strong"]);
  const manual = resolveAffinity([
    { marketId: "de", relation: "targets", cue: "locale_path", strength: "strong" },
    { marketId: "gb", relation: "targets", cue: "manual", strength: "strong", state: "accepted" },
  ]);
  assert.deepEqual(manual.markets, ["gb"]);
  const rejected = resolveAffinity([
    { marketId: "de", relation: "targets", cue: "locale_path", strength: "strong" },
    { marketId: "de", relation: "targets", cue: "manual", strength: "strong", state: "rejected" },
  ]);
  assert.equal(rejected.status, "unknown");
});

test("model geography relation: a bare place is 'about', not an audience", () => {
  assert.equal(fromGeographyRelation("Berlin")[0]?.marketId ?? "none", "none");
  assert.equal(fromGeographyRelation("Germany")[0].relation, "about");
  assert.equal(fromGeographyRelation("Germany", "Available in Germany for banks.")[0].relation, "targets");
});

test("geo filter respects hierarchy, global and unknown", () => {
  const de = resolveAffinity(inferFromText("Available in Germany"));
  assert.ok(matchesGeoFilter(de, ["eu"]) && matchesGeoFilter(de, ["de"]) && !matchesGeoFilter(de, ["us"]));
  assert.ok(!matchesGeoFilter(de, ["global"]));
  assert.ok(matchesGeoFilter(resolveAffinity([]), ["unknown"]) && !matchesGeoFilter(resolveAffinity([]), ["eu"]));
  assert.ok(matchesGeoFilter(de, []));
});

test("languages: normalization, any language kept, detection is cautious", () => {
  assert.deepEqual(normalizeLanguage("en_GB"), { tag: "en", region: "GB" });
  assert.deepEqual(normalizeLanguage("German"), { tag: "de", region: null });
  assert.deepEqual(normalizeLanguage("sw-KE"), { tag: "sw", region: "KE" });
  assert.equal(normalizeLanguage(""), null);
  assert.equal(needsTranslation("de-AT"), true);
  assert.equal(needsTranslation("en-AU"), false);
  assert.equal(needsTranslation(null), false);
  assert.equal(detectLanguage("これは日本語の文章です"), "ja");
  assert.equal(detectLanguage("short"), null);
  assert.equal(detectLanguage("Das ist der Vertrag und die Regeln für das Unternehmen, die nicht mit dem Recht ist und der Rest ist da"), "de");
  assert.equal(resolveLanguage([null, "fr-CA"], "irrelevant")?.source, "declared");
  assert.equal(resolveLanguage([null], "x"), null);
});

test("migration 0060 CHECK lists match the geo vocabulary", () => {
  const sql = readFileSync(new URL("../drizzle/0060_geo_language_layer.sql", import.meta.url), "utf8");
  const list = (column: string) => new RegExp("`" + column + "` text NOT NULL CHECK \\(`" + column + "` IN \\(([^)]*)\\)\\)").exec(sql)?.[1].replace(/['\s]/g, "").split(",") ?? [];
  assert.deepEqual(list("relation"), [...CI_GEO_RELATIONS]);
  assert.deepEqual(list("cue"), [...CI_GEO_CUES]);
  assert.deepEqual(list("strength"), [...CI_GEO_STRENGTHS]);
});

test("a signal stated as global and as a specific market is found under that market", () => {
  const row = (marketId: string) => ({ marketId, relation: "targets" as const, cue: "explicit_statement" as const, strength: "strong" as const, state: "proposed" as const });
  const resolved = resolveAffinity([row("global"), row("jp")]);
  assert.equal(resolved.status, "global");
  assert.ok(matchesGeoFilter(resolved, ["global"]) && matchesGeoFilter(resolved, ["jp"]) && matchesGeoFilter(resolved, ["apac"]));
  assert.ok(!matchesGeoFilter(resolved, ["us"]));
  assert.ok(!matchesGeoFilter(resolveAffinity([row("global")]), ["jp"]));
});

test("content about a market counts as a weak signal, and an office makes it strong", () => {
  const about = { marketId: "fi", relation: "about" as const, cue: "ai_relation" as const, strength: "weak" as const, state: "proposed" as const };
  const office = { marketId: "fi", relation: "based_in" as const, cue: "company_prior" as const, strength: "weak" as const, state: "proposed" as const };
  const alone = resolveAffinity([about]);
  assert.equal(alone.status, "targeted");
  assert.equal(alone.strength, "weak");
  assert.ok(matchesGeoFilter(alone, ["fi"]) && matchesGeoFilter(alone, ["nordics"]));
  assert.equal(resolveAffinity([about, office]).strength, "strong");
  assert.equal(resolveAffinity([office]).status, "unknown");
});

test("company scan: offices and legal entities become presence, and an office plus content is strong", async () => {
  const { extractCompanyPresence } = await import("../lib/competitive-intelligence/company-presence");
  const found = extractCompanyPresence({
    companyName: "Vicosight",
    documents: [
      { url: "https://vicosight.com/about-us", text: "Vicosight Oy is a software company. Our offices: Helsinki, Stockholm and Amsterdam. Customers in Germany use it." },
      { url: "https://vicosight.com/blog/launch", text: "We shipped a feature for customers in Denmark." },
    ],
  });
  const by = (m: string) => found.find((f) => f.marketId === m);
  assert.equal(by("fi")?.relation, "based_in");
  assert.equal(by("fi")?.strength, "strong");
  assert.equal(by("se")?.relation, "operates_in");
  assert.ok(by("nl"));
  assert.equal(by("dk"), undefined, "a customer mention on a blog is not an office");
  assert.equal(by("de"), undefined, "customers in Germany are outside the office window");

  // An ambiguous suffix needs one candidate country nearby; two cannot decide.
  const gmbh = extractCompanyPresence({ companyName: "Acme", documents: [{ url: "https://acme.com/imprint", text: "Acme GmbH, Vienna, Austria. Registered in Austria." }] });
  assert.equal(gmbh.find((f) => f.kind === "legal_entity")?.marketId, "at");
  const unclear = extractCompanyPresence({ companyName: "Acme", documents: [{ url: "https://acme.com/imprint", text: "Acme GmbH serves Germany and Austria." }] });
  assert.equal(unclear.find((f) => f.kind === "legal_entity"), undefined);

  // Corroboration: presence rows read as company priors lift weak content about the same market to strong.
  const rows = [
    { marketId: "fi", relation: "about" as const, cue: "ai_relation" as const, strength: "weak" as const },
    { marketId: "fi", relation: "based_in" as const, cue: "company_prior" as const, strength: "strong" as const },
  ];
  assert.equal(resolveAffinity(rows).strength, "strong");
});
