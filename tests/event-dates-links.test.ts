import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { validateEventCandidates } from "../lib/competitive-intelligence/event-extraction";

const now = new Date("2026-11-30T12:00:00.000Z");

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  const eventsModule = loadServerModule<typeof import("../lib/competitive-intelligence/events-repository")>(
    "lib/competitive-intelligence/events-repository.ts", { "./repository": { getCiRepository: () => ({}) } },
  );
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
    "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
  );
  const { CiEventService } = loadServerModule<typeof import("../lib/competitive-intelligence/event-service")>(
    "lib/competitive-intelligence/event-service.ts", { "./events-repository": eventsModule },
  );
  for (const [id, category] of [["esma", "industry_governance"], ["vendor", "competitor"]] as const) {
    await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self) VALUES (?, ?, ?, ?, ?, '[]', '[]', 0)").bind(id, id.toUpperCase(), id, category, `https://${id}.example.com/`).run();
  }
  const events = new eventsModule.D1EventRepository(db);
  let counter = 0;
  const service = new CiEventService({ repository: new D1CompetitiveIntelligenceRepository(db), events, now: () => now, id: () => `id-${++counter}` });
  return { mf, db, events, service };
}

const base = {
  datePrecision: "day" as const, appearanceRole: null, context: null, state: "accepted" as const, origin: "manual" as const, manualNote: "note",
  sourceUrl: null, confidence: null, rationale: null, supersedesId: null, operationId: null, taskId: null, schemaVersion: null,
  rejectionReason: null, createdAt: "2026-11-30T10:00:00.000Z", reviewedAt: "2026-11-30T10:00:00.000Z", citations: [],
};

test("an event keeps every stated date and a correction carries them to the new version", async () => {
  const { mf, events, service } = await open();
  try {
    await events.insertEvents([{
      ...base, id: "reg", companyId: "esma", eventType: "other", eventDate: "2026-08-12",
      description: "Consultation on Taxonomy KPIs under the Delegated Act",
      dates: [{ label: "Consultation opens", date: "2026-07-01", datePrecision: "day" }, { label: "Deadline", date: "2026-08-12", datePrecision: "day" }],
    }]);
    const stored = await events.getEvent("reg");
    assert.deepEqual(Array.from(stored?.dates ?? [], (entry) => `${entry.label} ${entry.date}`), ["Consultation opens 2026-07-01", "Deadline 2026-08-12"]);
    const { event } = await service.correctEvent("reg", { description: "Taxonomy KPIs consultation", manualNote: "clearer wording" });
    assert.equal(event?.dates.length, 2);
  } finally { await mf.dispose(); }
});

test("a vendor webinar is suggested, verified into a link, shown from both sides and survives a correction", async () => {
  const { mf, events, service } = await open();
  try {
    await events.insertEvents([
      { ...base, id: "reg", companyId: "esma", eventType: "other", eventDate: "2026-08-12", description: "Consultation deadline on Taxonomy Disclosures Delegated Act KPIs", dates: [] },
      { ...base, id: "web", companyId: "vendor", eventType: "event_appearance", eventDate: "2026-09-02", description: "Webinar: preparing for the Taxonomy Disclosures Delegated Act KPIs", dates: [] },
      { ...base, id: "draft", companyId: "vendor", eventType: "event_appearance", state: "proposed", eventDate: "2026-09-03", description: "Webinar on Taxonomy Disclosures Delegated Act KPIs again", dates: [] },
    ]);
    const before = await service.eventLinks("reg");
    assert.deepEqual(Array.from(before.suggestions, (item) => item.event.id), ["web"]);
    assert.equal(before.suggestions[0].relation, "vendor_response");
    // Suggestions are not stored.
    assert.equal((await events.listLinks("reg")).length, 0);

    await assert.rejects(() => service.verifyEventLink("reg", { linkedEventId: "draft" }), /Only reviewed/);
    const verified = await service.verifyEventLink("reg", { linkedEventId: "web" });
    assert.equal(verified.links[0].relation, "vendor_response");
    assert.equal(verified.links[0].event.id, "web");
    assert.equal(verified.suggestions.length, 0);
    assert.equal((await service.eventLinks("web")).links[0].event.id, "reg");
    await assert.rejects(() => service.verifyEventLink("web", { linkedEventId: "reg" }), /already linked/);

    const corrected = await service.correctEvent("reg", { description: "Taxonomy KPIs consultation deadline", manualNote: "wording" });
    const afterCorrection = await service.eventLinks(corrected.event!.id);
    assert.equal(afterCorrection.links.length, 1);
    assert.equal(afterCorrection.links[0].event.id, "web");

    const removed = await service.removeEventLink(corrected.event!.id, afterCorrection.links[0].id);
    assert.equal(removed.links.length, 0);
  } finally { await mf.dispose(); }
});

test("extraction keeps further dates only when a cited excerpt states them", () => {
  const excerpt = "A consultation running from 26 May 2026 to 07 July 2026 (deadline 07 July 2026) on CSDR guidelines for post-trading procedures.";
  const span = { evidenceSpanId: "s1", evidenceId: "e1", text: excerpt } as never;
  const result = validateEventCandidates({
    events: [{
      eventDate: "2026-07-07", datePrecision: "day", dateLabel: "Deadline", eventType: "other", appearanceRole: null,
      description: "CSDR guidelines consultation closes 7 July; opened 26 May", context: null, confidence: 90, rationale: "stated",
      dates: [
        { label: "Consultation opens", date: "2026-05-26", datePrecision: "day" },
        { label: "Invented date", date: "2026-09-09", datePrecision: "day" },
        { label: "Deadline again", date: "2026-07-07", datePrecision: "day" },
      ],
      evidence: [{ evidenceId: "e1", evidenceSpanId: "s1" }],
    }],
  }, { evidence: [{ id: "e1", normalizedContent: excerpt, publishedAt: null } as never], spans: [span] });
  assert.equal(result.rejections.length, 0);
  assert.deepEqual(Array.from(result.candidates[0].dates, (entry) => `${entry.label} ${entry.date}`), ["Consultation opens 2026-05-26", "Deadline 2026-07-07"]);
});

test("merging a duplicate keeps one event with both dates, retires the other and keeps history", async () => {
  const { mf, events, service } = await open();
  try {
    await events.insertEvents([
      { ...base, id: "opens", companyId: "esma", eventType: "other", eventDate: "2026-09-09", description: "Consultation opens on Prospectus Regulation disclosure guidelines", dates: [] },
      { ...base, id: "closes", companyId: "esma", eventType: "other", eventDate: "2026-11-09", description: "Consultation deadline for Prospectus Regulation disclosure guidelines", dates: [] },
      { ...base, id: "web", companyId: "vendor", eventType: "event_appearance", eventDate: "2026-11-20", description: "Webinar on Prospectus Regulation disclosure guidelines", dates: [] },
      { ...base, id: "other", companyId: "vendor", eventType: "other", eventDate: "2026-11-20", description: "Something else", dates: [] },
    ]);
    await service.verifyEventLink("opens", { linkedEventId: "web" });
    await assert.rejects(() => service.mergeEvents("closes", { mergeId: "other", note: "x" }), /same organisation/);
    await assert.rejects(() => service.mergeEvents("closes", { mergeId: "opens", note: "" }), /why/);
    const merged = await service.mergeEvents("closes", { mergeId: "opens", note: "Same consultation: opening and closing date", keepLabel: "Deadline", mergeLabel: "Consultation opens", description: "Prospectus Regulation disclosure guidelines consultation, open 9 Sep to 9 Nov" });
    assert.deepEqual(Array.from(merged.event?.dates ?? [], (entry) => `${entry.label} ${entry.date}`), ["Consultation opens 2026-09-09", "Deadline 2026-11-09"]);
    assert.equal(merged.event?.eventDate, "2026-11-09");
    const visible = await events.listEvents({ companyIds: ["esma"], states: ["accepted"] });
    assert.deepEqual(Array.from(visible, (event) => event.id), [merged.event!.id]);
    const history = await events.getSupersessionChain(merged.retiredEventId);
    assert.equal(history[0].state, "rejected");
    assert.match(history[0].rejectionReason ?? "", /^merged_into:/);
    assert.equal(history.at(-1)?.id, "opens");
    const links = await service.eventLinks(merged.event!.id);
    assert.deepEqual(Array.from(links.links, (link) => link.event.id), ["web"]);
  } finally { await mf.dispose(); }
});
