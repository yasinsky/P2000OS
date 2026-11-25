import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1GeoRepository } from "../lib/competitive-intelligence/geo-repository";
import { geoFilterParam, inferAffinities, matchesGeoFilter, parseGeoFilter } from "../lib/competitive-intelligence/geo-signals";
import { isMarketId } from "../lib/competitive-intelligence/markets";
import { knownTerritories } from "../lib/competitive-intelligence/regulation-territories";

const now = "2026-11-25T10:00:00.000Z";

async function open(applyMigrations = true) {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB");
  if (applyMigrations) {
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
  }
  return { mf, repo: new D1GeoRepository(db as unknown as D1Database) };
}

test("a German page is stored with cues, resolved, filtered by hierarchy, and a person overrides it", async () => {
  const { mf, repo } = await open();
  try {
    const candidates = inferAffinities({ text: "Jetzt verfügbar. Available in Germany.", url: "https://acme.com/de-de/news" });
    await repo.saveCandidates("evidence", "e1", candidates, now);
    await repo.saveCandidates("evidence", "e1", candidates, now); // idempotent
    const resolved = (await repo.resolve("evidence", ["e1", "e2"]));
    assert.equal(resolved.get("e1")?.status, "targeted");
    assert.deepEqual(resolved.get("e1")?.markets, ["de"]);
    assert.equal(resolved.get("e1")?.strength, "strong");
    assert.equal(resolved.get("e2")?.status, "unknown", "no rows is unknown, not global");
    assert.ok(matchesGeoFilter(resolved.get("e1")!, ["eu"]));

    await repo.decide("evidence", "e1", "de", "rejected", now);
    assert.equal((await repo.resolve("evidence", ["e1"])).get("e1")?.status, "unknown");
    await repo.saveCandidates("evidence", "e1", candidates, now); // re-inference does not undo the decision
    assert.equal((await repo.resolve("evidence", ["e1"])).get("e1")?.status, "unknown");
  } finally {
    await mf.dispose();
  }
});

test("regulation territories seed once and list; language and translation link to their source", async () => {
  const { mf, repo } = await open();
  try {
    await repo.seedRegulationTerritories(now);
    await repo.seedRegulationTerritories(now);
    const map = await repo.listRegulationTerritories(["gdpr", "csrd", "iso-27001"]);
    assert.deepEqual(map.get("gdpr"), ["eea"]);
    assert.deepEqual(map.get("csrd"), ["eu"]);
    assert.equal(map.has("iso-27001"), false, "standards have no territory");

    await repo.saveEvidenceLanguage("e1", { tag: "de", region: "AT", source: "declared" }, now);
    await repo.saveTranslation({ subjectType: "signal_evidence", subjectId: "se1", kind: "excerpt", sourceLanguage: "de", textEn: "Now available.", modelVersion: "1.0.0" }, now);
    await repo.saveTranslation({ subjectType: "signal_evidence", subjectId: "se1", kind: "excerpt", sourceLanguage: "de", textEn: "Now on sale.", modelVersion: "1.0.1" }, now);
    const t = (await repo.listTranslations("signal_evidence", ["se1"])).get("se1");
    assert.equal(t?.length, 1);
    assert.equal(t?.[0].textEn, "Now on sale.");
  } finally {
    await mf.dispose();
  }
});

test("without the migration every read is empty and every write is a no-op", async () => {
  const { mf, repo } = await open(false);
  try {
    assert.equal(await repo.saveCandidates("evidence", "e1", inferAffinities({ text: "Available in France." }), now), 0);
    assert.equal((await repo.resolve("evidence", ["e1"])).get("e1")?.status, "unknown");
    assert.equal((await repo.listRegulationTerritories(["gdpr"])).size, 0);
  } finally {
    await mf.dispose();
  }
});

test("territory table and geo URL param", () => {
  assert.deepEqual(knownTerritories("GDPR"), ["eea"]);
  assert.deepEqual(knownTerritories("Some New Act"), []);
  assert.deepEqual(parseGeoFilter("EU, de,nowhere,unknown", isMarketId), ["eu", "de", "unknown"]);
  assert.equal(geoFilterParam([]), undefined);
  assert.equal(geoFilterParam(["eu", "de"]), "eu,de");
});
