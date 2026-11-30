import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Miniflare } from "miniflare";
import { PageCardPanel } from "../components/rail/page-card-panel";
import { EventThread } from "../components/rail/timeline/event-thread";
import { D1PageCardRepository, type SavedCard } from "../lib/competitive-intelligence/page-card-repository";
import type { PageCard } from "../lib/competitive-intelligence/page-card";
import type { CiEvent } from "../lib/competitive-intelligence/events";

const card: PageCard = {
  schemaVersion: "1", pageType: "blog_post", purpose: "Announce the Atlas 4 release.", reader: "Existing customers", summary: "Atlas 4 ships with a new reporting engine.",
  takeaway: "Customers can upgrade today.", topics: ["Atlas", "Reporting"], keywords: [], entities: [],
  dates: [{ iso: "2026-03-12", meaning: "Release date", blockId: "b1" }],
  figures: [{ value: "40%", unit: null, what: "faster report builds", blockId: "b1", excerpt: "40% faster" }],
  keyPoints: [{ point: "New reporting engine", blockIds: ["b1"], excerpts: ["reporting engine"] }],
  mainBlockIds: ["b1"], secondaryBlockIds: [],
  ctas: [{ label: "Book a demo", href: "https://acme.com/demo", intent: "Start a sales conversation", leadsTo: "landing", internal: true }],
};
const saved = (patch: Partial<SavedCard> = {}): SavedCard => ({
  evidenceId: "ev-1", status: "ok", canonicalUrl: "https://acme.com/blog/atlas-4", pageType: "blog_post", fingerprint: "f", card, dropped: [], rejection: null,
  reusedFrom: null, modelId: "m", costUsd: 0.003, createdAt: "2026-11-17T00:00:00.000Z", ...patch,
});

test("the page card panel shows type, points, figures, dates and where calls to action lead", () => {
  const html = renderToStaticMarkup(createElement(PageCardPanel, { saved: saved({ dropped: ["figure #N/A"] }) }));
  for (const text of ["What this page is", "blog post", "Announce the Atlas 4 release.", "For: Existing customers", "New reporting engine", "40%", "faster report builds", "2026-03-12", "Release date", "Book a demo", "leads to a landing", "Reporting", "1 item the page did not support was left out."]) {
    assert.ok(html.includes(text), `missing: ${text}`);
  }
  assert.equal(renderToStaticMarkup(createElement(PageCardPanel, { saved: saved({ card: null }) })), "", "a rejected card shows nothing");
});

const event = (patch: Partial<CiEvent> & Pick<CiEvent, "id" | "description">): CiEvent => ({
  companyId: "acme", companyName: "Acme", companyCategory: "competitor", companyIsSelf: false, companyArchived: false,
  eventDate: "2026-03-12", datePrecision: "day", eventType: "release", appearanceRole: null, context: null, state: "accepted", origin: "manual",
  manualNote: "n", sourceUrl: null, confidence: null, rationale: null, supersedesId: null, supersededById: null, relation: null, relatedEventId: null,
  operationId: null, taskId: null, schemaVersion: null, rejectionReason: null, createdAt: "2026-03-12T00:00:00.000Z", reviewedAt: null, citations: [], dates: [], ...patch,
});

test("an event shows the earlier event it updates and the later events that update it", () => {
  const first = event({ id: "e1", description: "Atlas 4 shipped", eventDate: "2026-03-12" });
  const second = event({ id: "e2", description: "Atlas 4 general availability", eventDate: "2026-05-20", relation: "update", relatedEventId: "e1" });
  const events = new Map([[first.id, first], [second.id, second]]);
  const render = (id: string, map = events) => renderToStaticMarkup(createElement(EventThread, { event: map.get(id)!, events: map, onPick: () => {} }));
  assert.match(render("e2"), /Thread[\s\S]*Updates[\s\S]*Atlas 4 shipped/);
  assert.match(render("e1"), /Updated by[\s\S]*Atlas 4 general availability/);
  assert.doesNotMatch(render("e1"), /Updates </);
  assert.match(render("e2", new Map([[second.id, second]])), /an earlier event outside the current view\. Open it/);
  const alone = event({ id: "e3", description: "Unrelated" });
  assert.equal(render("e3", new Map([[alone.id, alone]])), "", "an unlinked event has no thread");
});

test("forEvidence returns a card, follows a reused card to its source, and is null without one", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  try {
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self) VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.com/', '[]', '[]', 0)").run();
    for (const id of ["ev-1", "ev-2", "ev-3"]) {
      await db.prepare("INSERT INTO ci_evidence (id, company_id, title, canonical_url, retrieved_at, original_content, normalized_content, original_hash, normalized_hash) VALUES (?, 'acme', ?, ?, '2026-11-17', 'x', 'x', ?, ?)").bind(id, id, `https://acme.com/${id}`, `${id}-o`, `${id}-n`).run();
    }
    const repo = new D1PageCardRepository(db);
    const base = { companyId: "acme", canonicalUrl: "https://acme.com/blog/a", pageType: "blog_post", templateKey: "t", fingerprint: "f", schemaVersion: "1", now: "2026-11-17T00:00:00.000Z" };
    await repo.save({ ...base, evidenceId: "ev-1", status: "ok", cardJson: JSON.stringify(card), dropped: ["x"] });
    await repo.save({ ...base, evidenceId: "ev-2", status: "reused", reusedFrom: "ev-1", cardJson: null });
    assert.equal((await repo.forEvidence("ev-1"))?.card?.purpose, "Announce the Atlas 4 release.");
    const reused = await repo.forEvidence("ev-2");
    assert.equal(reused?.status, "reused");
    assert.equal(reused?.card?.summary, card.summary, "a reused card shows its source card");
    assert.equal(await repo.forEvidence("ev-3"), null);
  } finally {
    await mf.dispose();
  }
});
