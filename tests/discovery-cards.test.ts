import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { loadDiscoveryCards } from "../lib/competitive-intelligence/discovery/cards-server";
import { isWaiting } from "../lib/competitive-intelligence/discovery/lifecycle";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  for (const [id, name] of [["a", "Acme"], ["b", "Beta"]]) {
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES (?, ?, ?, 'competitor', 'active', ?, '[]', '[]', 'x', 'x')`).bind(id, name, id, `https://${id}.example/`).run();
  }
  return { mf, db, repository: new D1DiscoveryRepository(db) };
}

const at = "2026-12-02T09:00:00.000Z";

test("cards carry what a person decides on: candidates, the downloads survey with type labels, and why a lane is out of date", async () => {
  const { mf, repository } = await open();
  try {
    const downloads = (await repository.ensure({ companyId: "a", lane: "gated_downloads", origin: "on_demand", now: at })).workstream;
    await repository.transition(downloads.id, "propose", {
      now: at, proposal: [{ url: "https://a.example/r", title: "Report", assetType: "report", gate: "form", score: 60, reasons: [] }],
      detail: { survey: { gated: 5, unclear: 1, open: 2, byType: { ebook: 3, report: 2 }, pagesRead: 6, capped: true } },
    });
    const notes = (await repository.ensure({ companyId: "b", lane: "release_notes", origin: "on_demand", now: at })).workstream;
    await repository.transition(notes.id, "propose", { now: at });
    await repository.transition(notes.id, "confirm_monitor", { now: at, chosen: [{ sourceId: "s1", url: "https://b.example/changelog" }] });
    await repository.transition(notes.id, "mark_stale", { now: at, detail: { reason: "The monitored source was turned off." } });

    const cards = (await loadDiscoveryCards({ repository }))!;
    const download = cards.find((card) => card.id === downloads.id)!;
    assert.equal(download.laneLabel, "Downloadable content");
    assert.equal(download.candidates[0]!.assetTypeLabel, "Report");
    assert.deepEqual(download.survey, { gated: 5, unclear: 1, open: 2, byTypeLabels: "3 e-book, 2 report", pagesRead: 6, capped: true });
    const stale = cards.find((card) => card.id === notes.id)!;
    assert.equal(stale.staleReason, "The monitored source was turned off.");
    assert.equal(stale.survey, null);
    assert.deepEqual(cards.filter((card) => isWaiting(card.state)).map((card) => card.companyName).sort(), ["Acme", "Beta"]);
  } finally { await mf.dispose(); }
});

test("a company filter narrows the cards, and nothing is returned before the tables exist", async () => {
  const { mf, repository } = await open();
  try {
    await repository.ensure({ companyId: "a", lane: "release_notes", origin: "on_demand", now: at });
    await repository.ensure({ companyId: "b", lane: "release_notes", origin: "on_demand", now: at });
    assert.deepEqual((await loadDiscoveryCards({ repository, companyId: "b" }))!.map((card) => card.companyName), ["Beta"]);
    assert.equal(await loadDiscoveryCards({ repository: { ready: async () => false } as unknown as D1DiscoveryRepository }), null);
  } finally { await mf.dispose(); }
});

test("cards know which companies marked their name as shared, so a card does not suggest it twice", async () => {
  const { mf, db, repository } = await open();
  try {
    assert.deepEqual([...(await repository.sharedNameCompanyIds())], []);
    await db.prepare("UPDATE ci_companies SET name_shared = 1 WHERE id = 'a'").run();
    assert.deepEqual([...(await repository.sharedNameCompanyIds())], ["a"]);
    await repository.ensure({ companyId: "a", lane: "release_notes", origin: "on_demand", now: at });
    const cards = (await loadDiscoveryCards({ repository }))!;
    assert.equal(cards.find((card) => card.companyId === "a")!.nameShared, true);
  } finally { await mf.dispose(); }
});
