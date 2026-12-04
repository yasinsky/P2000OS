import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import { deriveStatements } from "../lib/statements";
import { resolveChatSelection } from "../lib/competitive-intelligence/chat-selection";
import { CiValidationError } from "../lib/competitive-intelligence/types";
import { ciErrorResponse, readRequestObject, validRequestId } from "../lib/competitive-intelligence/http";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { knowledgeCompanyIds, toScopeCompany } from "../lib/scope";
import { answerEvidenceQuestion } from "../lib/competitive-intelligence/evidence-chat";
import { loadRegulatoryConnections } from "../lib/competitive-intelligence/regulatory-connections";
import { runSignalExtraction, reviewSignalCandidates } from "../lib/competitive-intelligence/signal-extraction";
import { RegulatoryKnowledgeLinks } from "../components/rail/regulatory-knowledge-links";
import { MarketContextControl } from "../components/rail/market-context-control";
import { dateInMetadata, dateMentionedIn, validateEventCandidates } from "../lib/competitive-intelligence/event-extraction";
import { CI_EVENT_TYPES, normalizeEventDate, parseManualEventInput, type CiEvent } from "../lib/competitive-intelligence/events";
import { buildCompanyProfileEvidenceSpans } from "../lib/competitive-intelligence/profile-scan";
import { companyProfileReviewQueue } from "../lib/competitive-intelligence/profile-review-queue";
import {
  buildTimelineLayout,
  clusterPoints,
  detectStageShifts,
  parseTimelineFilters,
  timelineHref,
  visibleEvents,
  type TimelineCompany,
  type TimelineFilters,
} from "../lib/competitive-intelligence/timeline";
import { assessTrendReadiness, validateTrends } from "../lib/competitive-intelligence/trend-synthesis";

const now = new Date("2026-10-19T12:00:00.000Z");
// Modules loaded through loadServerModule run in another realm; compare their values as JSON.
const same = (actual: unknown, expected: unknown, message?: string) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);
const filters = (patch: Partial<TimelineFilters> = {}): TimelineFilters => ({ window: "1y", types: [], state: "accepted", showArchived: false, showEvidence: false, showSignals: false, showStages: false, marketContext: true, ...patch });

function event(patch: Partial<CiEvent> & Pick<CiEvent, "id">): CiEvent {
  return {
    companyId: "acme", companyName: "Acme", companyCategory: "competitor", companyIsSelf: false, companyArchived: false,
    eventDate: "2026-03-12", datePrecision: "day", eventType: "release", appearanceRole: null, description: "Shipped Atlas 4",
    context: null, state: "accepted", origin: "manual", manualNote: "Seen at launch", sourceUrl: null, confidence: null,
    rationale: null, supersedesId: null, supersededById: null, relation: null, relatedEventId: null, operationId: null, taskId: null, schemaVersion: null,
    rejectionReason: null, createdAt: "2026-03-12T00:00:00.000Z", reviewedAt: null, citations: [], dates: [], ...patch,
  };
}

const companies: TimelineCompany[] = [
  { id: "acme", name: "Acme", isSelf: false, category: "competitor", archived: false },
  { id: "us", name: "Us", isSelf: true, category: "competitor", archived: false },
  { id: "old", name: "Old Co", isSelf: false, category: "competitor", archived: true },
  { id: "reg", name: "Regulator", isSelf: false, category: "industry_governance", archived: false },
];

// --- Pure layout ------------------------------------------------------------

test("regulatory context toggle preserves company and source filters, resets pagination and event focus", () => {
  const params = { tab: "timeline", scope: "acme", source: "source-a", event: "event-a", page: "2", insightPage: "3" };
  const included = renderToStaticMarkup(createElement(MarketContextControl, { path: "/context", params }));
  assert.match(included, /Regulatory market context · Included/);
  assert.match(included, /scope=acme&amp;source=source-a&amp;market=0/);
  assert.doesNotMatch(included, /[?&](amp;)?(event|page|insightPage)=/);
  const hidden = renderToStaticMarkup(createElement(MarketContextControl, { path: "/context", params: { ...params, market: "0" } }));
  assert.match(hidden, /Include regulatory context/);
  assert.doesNotMatch(hidden, /market=0/);
});

test("lanes put Self first, order points by date, and draw month precision as a span", () => {
  const layout = buildTimelineLayout({
    now, companies, filters: filters(),
    events: [
      event({ id: "late", eventDate: "2026-09-01", datePrecision: "month", description: "Pricing overhaul" }),
      event({ id: "early", eventDate: "2026-02-03" }),
      event({ id: "mine", companyId: "us", companyName: "Us", companyIsSelf: true, eventDate: "2026-05-05" }),
    ],
  });
  same(layout.lanes.map((lane) => lane.id), ["market", "us", "acme"], "market band, then Self, then the rest; archived lanes hidden");
  assert.equal(layout.lanes[1].isSelf, true);
  const acme = layout.lanes[2].points;
  same(acme.map((point) => point.id), ["early", "late"]);
  assert.equal(acme[0].span, false);
  assert.equal(acme[0].end - acme[0].start, 1);
  assert.equal(acme[1].span, true, "month precision renders as a span");
  assert.equal(acme[1].end - acme[1].start, 30, "September spans its 30 days");
  assert.ok(acme[0].start < acme[1].start && acme[1].start < layout.nowDay);
});

test("a future regulation-effective event renders in the market band, right of Now", () => {
  const layout = buildTimelineLayout({
    now, companies, filters: filters({ window: "90d" }),
    events: [
      event({ id: "reg-1", companyId: "reg", companyName: "Regulator", companyCategory: "industry_governance", eventType: "regulation_effective", eventDate: "2027-06-30" }),
      event({ id: "mkt", eventType: "market_event", eventDate: "2026-07-01" }),
    ],
  });
  const market = layout.lanes[0];
  same(market.points.map((point) => point.id), ["mkt", "reg-1"], "regulator and market-type events sit in the band");
  const future = market.points[1];
  assert.equal(future.future, true);
  assert.ok(future.start > layout.nowDay, "future events are right of Now");
  assert.ok(layout.totalDays > future.end, "the canvas extends past the future event");
  assert.equal(layout.futureCount, 1);
  assert.equal(layout.lanes.find((lane) => lane.id === "reg"), undefined, "regulators get no company lane");
});

test("review state and archive visibility: accepted by default, proposed with state=all, rejected and superseded never", () => {
  const events = [
    event({ id: "a", state: "accepted" }),
    event({ id: "p", state: "proposed" }),
    event({ id: "r", state: "rejected" }),
    event({ id: "s", state: "accepted", supersededById: "a" }),
    event({ id: "x", companyId: "old", companyArchived: true }),
  ];
  same(visibleEvents(events, filters()).map((item) => item.id), ["a"]);
  same(visibleEvents(events, filters({ state: "all" })).map((item) => item.id), ["a", "p"]);
  same(visibleEvents(events, filters({ showArchived: true })).map((item) => item.id), ["a", "x"]);
  const layout = buildTimelineLayout({ now, companies, events, filters: filters({ state: "all", showArchived: true }) });
  const old = layout.lanes.find((lane) => lane.id === "old");
  assert.equal(old?.archived, true, "Show archived includes archived lanes, marked read-only");
  assert.equal(layout.lanes.find((lane) => lane.id === "acme")?.points.find((point) => point.id === "p")?.dashed, true);
  same(visibleEvents(events, filters({ types: ["funding"] })), []);
});

test("filters round-trip through the URL and points cluster within the threshold", () => {
  const parsed = parseTimelineFilters({ window: "2y", types: "release,nonsense,funding", state: "all", showArchived: "1", evidence: "1" });
  same(parsed, { window: "2y", types: ["release", "funding"], state: "all", showArchived: true, showEvidence: true, showSignals: false, showStages: false, marketContext: true });
  same(parseTimelineFilters({ window: "forever" }), filters());
  assert.equal(timelineHref({ scope: "others" }, filters()), "/context?tab=timeline&scope=others");
  assert.equal(timelineHref({}, parsed, { window: "1y" }), "/context?tab=timeline&types=release%2Cfunding&state=all&showArchived=1&evidence=1");
  const point = (id: string, start: number) => ({ id, kind: "event" as const, companyId: "acme", start, end: start + 1, span: false, dashed: false, future: false, label: id, date: "", eventType: null });
  const clusters = clusterPoints([point("a", 10), point("b", 12), point("c", 13), point("d", 40)], 3);
  same(clusters.map((cluster) => cluster.points.map((p) => p.id)), [["a", "b", "c"], ["d"]]);
});

test("the evidence layer is optional and off by default", () => {
  const evidence = [{ id: "ev", companyId: "acme", title: "Release notes", date: "2026-04-01T00:00:00.000Z" }];
  assert.equal(buildTimelineLayout({ now, companies, events: [], evidence, filters: filters() }).lanes[2].points.length, 0);
  const layered = buildTimelineLayout({ now, companies, events: [], evidence, filters: filters({ showEvidence: true }) });
  assert.equal(layered.lanes.find((lane) => lane.id === "acme")?.points[0].kind, "evidence");
});

// --- Dates and validation ---------------------------------------------------

test("event dates normalise by precision and manual entry needs a note", () => {
  assert.equal(normalizeEventDate("2026-09", "month"), "2026-09-01");
  assert.equal(normalizeEventDate("2026-09-17", "month"), "2026-09-01");
  assert.equal(normalizeEventDate("2026-02-30", "day"), null);
  assert.equal(normalizeEventDate("2026-09", "day"), null);
  assert.throws(() => parseManualEventInput({ eventDate: "2026-09-01", eventType: "release", description: "Shipped" }), /Note on where this comes from is required/);
  assert.throws(() => parseManualEventInput({ eventDate: "2026-09-01", eventType: "launch", description: "x", manualNote: "y" }), /event type/);
  assert.throws(() => parseManualEventInput({ eventDate: "2026-09-01", eventType: "release", description: "x".repeat(141), manualNote: "y" }), /at most 140/);
  const parsed = parseManualEventInput({ eventDate: "2026-09", datePrecision: "month", eventType: "event_appearance", appearanceRole: "keynote", description: "Keynote at SaaStr", manualNote: "Agenda page" });
  assert.equal(parsed.eventDate, "2026-09-01");
  assert.equal(parsed.appearanceRole, "keynote");
});

test("a date counts only when the excerpt states it or the evidence was published that day", () => {
  assert.equal(dateMentionedIn("Atlas 4 ships on 12 March 2026.", "2026-03-12", "day"), true);
  assert.equal(dateMentionedIn("Available from March 12th, 2026", "2026-03-12", "day"), true);
  assert.equal(dateMentionedIn("Posted 2026-03-12", "2026-03-12", "day"), true);
  assert.equal(dateMentionedIn("Atlas 4 ships in March 2026.", "2026-03-12", "day"), false);
  assert.equal(dateMentionedIn("Atlas 4 ships in March 2026.", "2026-03-01", "month"), true);
  assert.equal(dateMentionedIn("Effective Sept 2027", "2027-09-01", "month"), true);
  assert.equal(dateMentionedIn("Coming in Q3", "2026-07-01", "month"), false);
  assert.equal(dateInMetadata("2026-03-12T09:00:00.000Z", "2026-03-12", "day"), true);
  assert.equal(dateInMetadata("2026-03-12T09:00:00.000Z", "2026-03-01", "month"), true);
  assert.equal(dateInMetadata(null, "2026-03-12", "day"), false);
});

const docs = [
  { id: "ev-1", canonicalUrl: "https://acme.com/news", title: "News", publishedAt: "2026-04-02T00:00:00.000Z", normalizedContent: "Acme ships Atlas 4 on 12 March 2026.\nNew pricing takes effect in September 2026.\nWe partnered with Globex this spring." },
  { id: "ev-2", canonicalUrl: "https://acme.com/blog", title: "Blog", publishedAt: null, normalizedContent: "Our CEO joined in 2019." },
];
const spans = buildCompanyProfileEvidenceSpans(docs);
const ref = (evidenceId: string, n: number) => ({ evidenceId, evidenceSpanId: `${evidenceId}:span-${String(n).padStart(3, "0")}` });
const candidate = (patch: Record<string, unknown>) => ({
  eventDate: "2026-03-12", datePrecision: "day", eventType: "release", appearanceRole: null, description: "Shipped Atlas 4",
  context: null, confidence: 90, rationale: "Stated in the news post", evidence: [ref("ev-1", 1)], ...patch,
});

test("extraction rejects unknown types, uncited dates and spans that do not belong to the evidence", () => {
  const output = {
    events: [
      candidate({}),
      candidate({ eventType: "launch_party" }),
      candidate({ eventType: "partnership", eventDate: "2026-04-15", description: "Partnered with Globex", evidence: [ref("ev-1", 3)] }),
      candidate({ eventType: "pricing_change", eventDate: "2026-09", datePrecision: "month", description: "New pricing", evidence: [ref("ev-1", 2)] }),
      candidate({ evidence: [{ evidenceId: "ev-2", evidenceSpanId: "ev-1:span-001" }] }),
      candidate({ evidence: [ref("ev-1", 99)] }),
      candidate({ eventType: "partnership", eventDate: "2026-04-02", description: "Globex partnership", evidence: [ref("ev-1", 3)] }),
      candidate({ eventDate: "2026-03-12", description: "Atlas 4 shipped again" }),
      candidate({ eventDate: "2026-02-30" }),
    ],
  };
  const { candidates, rejections } = validateEventCandidates(output, { evidence: docs, spans, existing: [] });
  same(candidates.map((item) => [item.eventType, item.eventDate, item.datePrecision, item.dateSource]), [
    ["release", "2026-03-12", "day", "excerpt"],
    ["pricing_change", "2026-09-01", "month", "excerpt"],
    ["partnership", "2026-04-02", "day", "metadata"],
  ]);
  assert.equal(candidates[0].citations[0].excerpt, "Acme ships Atlas 4 on 12 March 2026.", "excerpt resolved server-side, verbatim");
  assert.ok(candidates[2].confidence <= 70, "a metadata-only date caps confidence");
  same(rejections.map((item) => [item.index, item.code]), [
    [1, "UNKNOWN_EVENT_TYPE"],
    [2, "DATE_NOT_IN_EVIDENCE"],
    [4, "SPAN_NOT_IN_EVIDENCE"],
    [5, "UNKNOWN_EVIDENCE_SPAN"],
    [7, "DUPLICATE_EVENT"],
    [8, "INVALID_DATE"],
  ]);
  assert.equal(validateEventCandidates({ nope: 1 }, { evidence: docs, spans }).rejections[0].code, "MALFORMED_CANDIDATE");
  assert.equal(validateEventCandidates({ events: [candidate({})] }, { evidence: docs, spans, existing: [event({ id: "e", eventType: "release", eventDate: "2026-03-12" })] }).rejections[0].code, "DUPLICATE_EVENT");
});

test("a regulatory effective date cannot be supplied by publication metadata", () => {
  const evidence = [{ id: "rule", title: "Reporting rule", canonicalUrl: "https://reg.example/rule", publishedAt: "2026-10-12", normalizedContent: "The regulator has published its enterprise reporting rule.\nThe rule takes effect on 1 April 2027 for reporting organisations." }];
  const evidenceSpans = buildCompanyProfileEvidenceSpans(evidence);
  const output = { events: [
    candidate({ eventType: "regulation_published", eventDate: "2026-10-12", evidence: [ref("rule", 1)] }),
    candidate({ eventType: "regulation_effective", eventDate: "2026-10-12", evidence: [ref("rule", 1)] }),
    candidate({ eventType: "regulation_effective", eventDate: "2027-04-01", evidence: [ref("rule", 2)] }),
  ] };
  const { candidates, rejections } = validateEventCandidates(output, { evidence, spans: evidenceSpans });
  same(candidates.map((item) => [item.eventType, item.eventDate, item.dateSource]), [
    ["regulation_published", "2026-10-12", "metadata"],
    ["regulation_effective", "2027-04-01", "excerpt"],
  ]);
  same(rejections.map((item) => item.code), ["DATE_NOT_IN_EVIDENCE"]);
});

test("trends need three accepted events and every statement cites two supplied events", () => {
  assert.equal(assessTrendReadiness([{ id: "1" }, { id: "2" }], now).status, "insufficient");
  assert.match(assessTrendReadiness([{ id: "1" }], now).missing[0], /At least 3 accepted events.*1 is accepted/);
  assert.equal(assessTrendReadiness([{ id: "1" }, { id: "2" }, { id: "3" }], now).status, "ready");
  const { trends, rejections } = validateTrends({ trends: [
    { statement: "Moved upmarket across 2026 releases.", confidence: 70, eventIds: ["1", "2"] },
    { statement: "One-off", confidence: 50, eventIds: ["1", "1"] },
    { statement: "Invented", confidence: 50, eventIds: ["1", "zzz"] },
  ] }, ["1", "2", "3"]);
  same(trends.map((trend) => trend.eventIds), [["1", "2"]]);
  same(rejections.map((item) => item.code), ["TOO_FEW_CITATIONS", "UNKNOWN_EVENT_ID"]);
});

test("the migration's controlled event types match the TypeScript list", async () => {
  const sql = await readFile(new URL("../drizzle/0030_events.sql", import.meta.url), "utf8");
  const list = /`event_type` text NOT NULL CHECK \(`event_type` IN \(([\s\S]*?)\)\)/.exec(sql)?.[1] ?? "";
  same(list.match(/'([a-z_]+)'/g)?.map((item) => item.slice(1, -1)), [...CI_EVENT_TYPES]);
  assert.doesNotMatch(sql, /ALTER TABLE `ci_evidence` |UPDATE `ci_evidence` |DELETE FROM /, "evidence stays immutable, migration is additive");
  const setup = await readFile(new URL("../scripts/setup-local-d1.mjs", import.meta.url), "utf8");
  assert.match(setup, /drizzle\/0030_events\.sql/);
  assert.match(setup, /"0030_events\.sql": \["ci_events", "date_precision"\]/);
});

// --- Real D1 ------------------------------------------------------------------

async function openWorkspace() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    return await seedWorkspace(mf);
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

async function seedWorkspace(mf: Miniflare) {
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
  const eventsModule = loadServerModule<typeof import("../lib/competitive-intelligence/events-repository")>(
    "lib/competitive-intelligence/events-repository.ts", { "./repository": { getCiRepository: () => ({}) } },
  );
  const { CiEventService } = loadServerModule<typeof import("../lib/competitive-intelligence/event-service")>(
    "lib/competitive-intelligence/event-service.ts", { "./events-repository": eventsModule },
  );
  const repository = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database);
  const events = new eventsModule.D1EventRepository(db as unknown as D1Database);
  for (const [id, name, category, self] of [["acme", "Acme", "competitor", 0], ["us", "Us", "competitor", 1], ["reg", "Regulator", "industry_governance", 0]] as const) {
    await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self) VALUES (?, ?, ?, ?, ?, '[]', '[]', ?)").bind(id, name, id, category, `https://${id}.example.com/`, self).run();
  }
  for (const doc of docs) {
    await db.prepare(`INSERT INTO ci_evidence (id, company_id, title, canonical_url, published_at, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES (?, 'acme', ?, ?, ?, '2026-04-03T00:00:00.000Z', ?, ?, ?, ?)`).bind(doc.id, doc.title, doc.canonicalUrl, doc.publishedAt, doc.normalizedContent, doc.normalizedContent, `${doc.id}-o`, `${doc.id}-n`).run();
  }
  let counter = 0;
  const make = (router?: unknown, collector?: unknown) => new CiEventService({
    repository, events, router: router as never, collector: collector as never, now: () => now, id: () => `id-${++counter}`,
  });
  return { mf, db, repository, events, make };
}

const completed = (output: unknown) => ({
  execute: async (request: { taskId: string }) => ({
    taskId: request.taskId, moduleId: "competitor-intelligence", status: "completed", output, attempts: [{}],
    validation: { passed: true, checks: [] }, routing: { policyVersion: "test", reasonCode: "", explanation: "" }, usage: { latencyMs: 1 },
    selectedProviderId: "fake", selectedModelId: "fake-1",
  }),
});

test("manual events render without a model; the database refuses unknown types and notes-less manual rows", async () => {
  const { mf, db, events, make } = await openWorkspace();
  try {
    const noModel = { execute: async (request: { taskId: string }) => ({ taskId: request.taskId, status: "unresolved", unresolvedReason: "No eligible model is configured.", failureCode: "NO_ELIGIBLE_MODEL", attempts: [], validation: { passed: false, checks: [] }, routing: { policyVersion: "t", reasonCode: "", explanation: "" }, usage: { latencyMs: 0 } }) };
    const service = make(noModel);
    const { event: manual, warning } = await service.createManualEvent("acme", { eventDate: "2026-06-01", eventType: "funding", description: "Raised Series C", manualNote: "Press coverage" });
    assert.equal(warning, null);
    assert.equal(manual?.state, "accepted");
    assert.equal(manual?.origin, "manual");
    await service.createManualEvent("reg", { eventDate: "2027-01-01", eventType: "regulation_effective", description: "AI Act obligations apply", manualNote: "Official journal" });

    const run = await service.extractEvents("acme");
    assert.equal(run.status, "unresolved");
    const operation = await db.prepare("SELECT operation_type AS type, state, safe_error_code AS code, message FROM ci_operations WHERE id = ?").bind(run.operationId).first<Record<string, string>>();
    same([operation?.type, operation?.state, operation?.code], ["event_extraction", "unresolved", "NO_ELIGIBLE_MODEL"]);
    assert.match(operation?.message ?? "", /No eligible model is configured\. Manual and earlier accepted events still show/);

    const stored = await events.listEvents({ states: ["accepted"] });
    const layout = buildTimelineLayout({ now, companies, events: stored, filters: filters() });
    same(layout.lanes.find((lane) => lane.id === "acme")?.points.map((point) => point.label), ["Raised Series C"]);
    assert.equal(layout.lanes[0].points[0].future, true);

    await assert.rejects(db.prepare("INSERT INTO ci_events (id, company_id, event_date, event_type, description, origin, manual_note, created_at) VALUES ('bad', 'acme', '2026-01-01', 'launch', 'x', 'manual', 'n', 't')").run(), /CHECK/);
    await assert.rejects(db.prepare("INSERT INTO ci_events (id, company_id, event_date, event_type, description, origin, created_at) VALUES ('bad', 'acme', '2026-01-01', 'release', 'x', 'manual', 't')").run(), /CHECK/);
    await assert.rejects(service.createManualEvent("acme", { eventDate: "2026-06-01", eventType: "funding", description: "No note" }), /Note on where this comes from is required/);
  } finally {
    await mf.dispose();
  }
});

test("a manual event's source URL is collected and becomes the citation; a failed collection keeps the note", async () => {
  const { mf, events, repository, make } = await openWorkspace();
  try {
    const collector = { collect: async (_companyId: string, url: string) => (url.includes("news") ? { evidenceId: "ev-1" } : { evidenceId: null, errorCode: "ROBOTS_BLOCKED" }) };
    const service = make(undefined, collector);
    const quoted = await service.createManualEvent("acme", { eventDate: "2026-03-12", eventType: "release", description: "Atlas 4", manualNote: "Their newsroom", sourceUrl: "https://acme.com/news", quote: "ships atlas 4 on 12 march 2026" });
    same(quoted.event?.citations.map((citation) => [citation.evidenceId, citation.excerpt]), [["ev-1", "ships Atlas 4 on 12 March 2026"]], "the quote is stored as it appears in the evidence");
    same((await repository.listEvidenceProducts("ev-1")).map((link) => link.type), ["event"]);
    const blocked = await service.createManualEvent("acme", { eventDate: "2026-05-01", eventType: "partnership", description: "Globex deal", manualNote: "Heard on a call", sourceUrl: "https://acme.com/private" });
    assert.match(blocked.warning ?? "", /could not be collected \(ROBOTS_BLOCKED\)/);
    assert.equal(blocked.event?.citations.length, 0);
    assert.equal(blocked.event?.sourceUrl, "https://acme.com/private");
    // Every accepted event resolves to stored evidence or a manual note.
    for (const item of await events.listEvents({ states: ["accepted"] })) {
      assert.ok(item.citations.length > 0 || Boolean(item.manualNote), item.id);
    }
  } finally {
    await mf.dispose();
  }
});

test("extraction proposes cited candidates into the review queue; review accepts, edits and rejects with feedback", async () => {
  const { mf, db, repository, events, make } = await openWorkspace();
  try {
    const router = completed({ events: [
      candidate({}),
      candidate({ eventType: "pricing_change", eventDate: "2026-09", datePrecision: "month", description: "New pricing", evidence: [ref("ev-1", 2)] }),
      candidate({ eventType: "partnership", eventDate: "2026-04-02", description: "Globex partnership", confidence: 60, evidence: [ref("ev-1", 3)] }),
      candidate({ eventType: "leadership_change", eventDate: "2019-01-01", description: "CEO joined", evidence: [ref("ev-2", 1)] }),
    ] });
    const service = make(router);
    const run = await service.extractEvents("acme");
    assert.equal(run.status, "proposed");
    assert.equal(run.proposed, 3);
    same(run.rejections.map((item) => item.code), ["DATE_NOT_IN_EVIDENCE"]);
    const operation = await repository.getOperation(run.operationId);
    assert.equal(operation?.state, "awaiting_review");
    assert.match(operation?.message ?? "", /3 event candidates await review\. 1 rejected by validation \(date not in evidence 1\)/);

    const sets = await service.listEventCandidateSets("acme");
    assert.equal(sets.length, 1);
    assert.equal(sets[0].id, run.operationId);
    const queue = companyProfileReviewQueue([], [], { event: run.operationId }, { events: sets });
    same(queue.map((group) => [group.kind, group.pendingCount]), [["event", 3]]);
    assert.equal(visibleEvents(await events.listEvents({}), filters()).length, 0, "proposed events are not on the default timeline");

    const [release, pricing, partnership] = ["release", "pricing_change", "partnership"].map((type) => sets[0].items.find((item) => item.eventType === type)!);
    await assert.rejects(service.reviewEventCandidates("acme", run.operationId, { decisions: [{ itemId: release.id, decision: "accept" }] }), /Review every event/);
    const outcome = await service.reviewEventCandidates("acme", run.operationId, { decisions: [
      { itemId: release.id, decision: "accept" },
      { itemId: pricing.id, decision: "edit", editedValue: "Per-seat pricing replaced with usage tiers" },
      { itemId: partnership.id, decision: "reject", reasonCode: "insignificant" },
    ] });
    same([outcome.accepted, outcome.rejected], [[release.id], [partnership.id]]);
    assert.equal(outcome.edited.length, 1);

    const visible = visibleEvents(await events.listEvents({}), filters());
    same(visible.map((item) => item.description).sort(), ["Per-seat pricing replaced with usage tiers", "Shipped Atlas 4"]);
    const history = await events.listEventHistory("acme");
    const rejected = history.find((item) => item.id === partnership.id);
    assert.equal(rejected?.state, "rejected", "rejected events are retained in history");
    assert.equal(rejected?.rejectionReason, "insignificant");
    const original = history.find((item) => item.id === pricing.id);
    assert.equal(original?.supersededById, outcome.edited[0], "the edit is a supersession; the original stays");
    const chain = await events.getSupersessionChain(outcome.edited[0]);
    same(chain.map((item) => item.description), ["Per-seat pricing replaced with usage tiers", "New pricing"]);
    assert.equal(chain[0].citations[0].excerpt, "New pricing takes effect in September 2026.");

    const feedback = await db.prepare("SELECT entity_id AS id, decision, reason FROM ci_feedback WHERE entity_type = 'event' ORDER BY decision").all<Record<string, string>>();
    same(feedback.results.map((row: Record<string, string>) => row.decision), ["accept", "edit", "reject"]);
    assert.equal((await repository.listFeedback("event", release.id))[0].policyVersions.eventExtractionSchema, "ci_event_candidates_v1");
    same((await repository.listEvidenceProducts("ev-1")).map((link) => link.id).sort(), [outcome.edited[0], release.id].sort(), "accepted events mark their evidence processed; the rejected one does not");
    assert.equal((await repository.getOperation(run.operationId))?.state, "succeeded");
    assert.equal((await service.listEventCandidateSets("acme")).length, 0);

    // Unchanged evidence is not read again, so the model is not asked at all.
    const unread = await make(completed({ events: [candidate({})] })).extractEvents("acme");
    same([unread.status, unread.rejections.length], ["none", 0], "nothing new to read");
    // With delta extraction off the model does re-propose it, and validation refuses the duplicate.
    process.env.EVENT_DELTA_EXTRACTION = "off";
    try {
      const again = await make(completed({ events: [candidate({})] })).extractEvents("acme");
      same([again.status, again.rejections.map((item) => item.code)], ["none", ["DUPLICATE_EVENT"]], "an accepted event is not proposed twice");
    } finally { delete process.env.EVENT_DELTA_EXTRACTION; }
  } finally {
    await mf.dispose();
  }
});

test("corrections supersede; archived companies are excluded by default and read-only", async () => {
  const { mf, db, events, make } = await openWorkspace();
  try {
    const service = make();
    const { event: first } = await service.createManualEvent("acme", { eventDate: "2026-02-01", eventType: "release", description: "Atlas 3", manualNote: "Changelog" });
    const { event: corrected } = await service.correctEvent(first!.id, { eventDate: "2026-02-03", manualNote: "Changelog says the 3rd" });
    assert.equal(corrected?.supersedesId, first!.id);
    await assert.rejects(service.correctEvent(first!.id, { manualNote: "again" }), /already corrected/);
    same((await events.listEvents({ companyIds: ["acme"] })).map((item) => item.eventDate), ["2026-02-03"]);

    await db.prepare("UPDATE ci_companies SET status = 'archived' WHERE id = 'acme'").run();
    assert.equal((await events.listEvents({})).length, 0, "archived companies are excluded by default");
    const all = await events.listEvents({ includeArchived: true });
    assert.equal(all[0].companyArchived, true);
    await assert.rejects(service.createManualEvent("acme", { eventDate: "2026-06-01", eventType: "funding", description: "x", manualNote: "y" }), /read-only/);
    await assert.rejects(service.extractEvents("acme"), /read-only/);
  } finally {
    await mf.dispose();
  }
});

test("trend synthesis is gated by readiness, cites accepted events, and is reviewed", async () => {
  const { mf, db, events, make } = await openWorkspace();
  try {
    let calls = 0;
    const router = {
      execute: async (request: { taskId: string; taskKind: string; input: { events: Array<{ eventId: string }> } }) => {
        calls += 1;
        assert.equal(request.taskKind, "research_synthesis");
        const ids = request.input.events.map((item) => item.eventId);
        return completed({ trends: [
          { statement: "Shipped faster and moved to usage pricing across 2026.", confidence: 72, eventIds: ids.slice(0, 2) },
          { statement: "Uncited claim", confidence: 40, eventIds: [ids[0], "not-supplied"] },
        ] }).execute(request);
      },
    };
    const service = make(router);
    for (const [date, description] of [["2026-01-10", "Atlas 3"], ["2026-03-12", "Atlas 4"]]) {
      await service.createManualEvent("acme", { eventDate: date, eventType: "release", description, manualNote: "Changelog" });
    }
    const blocked = await service.synthesizeTrends("acme");
    assert.equal(blocked.status, "insufficient");
    assert.equal(calls, 0, "no model call below the readiness gate");
    assert.match(blocked.missing?.[0] ?? "", /At least 3 accepted events/);
    await service.createManualEvent("acme", { eventDate: "2026-09", datePrecision: "month", eventType: "pricing_change", description: "Usage pricing", manualNote: "Pricing page" });
    const run = await service.synthesizeTrends("acme");
    same([run.status, run.proposed], ["proposed", 1]);
    const [trend] = await events.listTrends({ companyIds: ["acme"] });
    assert.equal(trend.citations.length, 2);
    assert.equal(trend.state, "proposed");
    await assert.rejects(service.reviewTrend(trend.id, { decision: "reject" }), /rejection reason/);
    await service.reviewTrend(trend.id, { decision: "accept" });
    assert.equal((await events.listTrends({ states: ["accepted"] })).length, 1);
    await assert.rejects(service.reviewTrend(trend.id, { decision: "accept" }), /already reviewed/);
    const feedback = await db.prepare("SELECT decision FROM ci_feedback WHERE entity_type = 'trend'").all<Record<string, string>>();
    same(feedback.results.map((row: Record<string, string>) => row.decision), ["accept"]);
  } finally {
    await mf.dispose();
  }
});

test("the PRD route redirects into the rail view", async () => {
  const { default: config } = await import("../next.config");
  const redirects = await config.redirects!();
  const rule = redirects.find((item) => item.source === "/competitive-intelligence/context/timeline");
  assert.equal(rule?.destination, "/context?tab=timeline");
});

test("stage shifts need two classified items per month and follow the dominant stage", () => {
  const item = (date: string, stage: string, companyId = "acme") => ({ evidenceId: `${companyId}-${date}-${stage}`, companyId, date, stage });
  const shifts = detectStageShifts([
    item("2026-01-03", "problem_identification"), item("2026-01-20", "problem_identification"),
    item("2026-02-04", "supplier_selection"), // lone item: ignored
    item("2026-03-02", "supplier_selection"), item("2026-03-15", "supplier_selection"), item("2026-03-16", "problem_identification"),
    item("2026-04-01", "supplier_selection"), item("2026-04-02", "supplier_selection"),
  ]);
  same(shifts, [{ companyId: "acme", month: "2026-03-01", from: "problem_identification", to: "supplier_selection", items: 2 }]);
  same(detectStageShifts([item("2026-01-03", "bogus"), item("2026-01-04", "bogus")]), []);
});

test("signal and stage layers only render when asked and sit in their company's lane", () => {
  const signals = [{ id: "s1", companyId: "acme", statement: "Pricing starts at 49", date: "2026-05-02T08:00:00.000Z", occurrenceCount: 5, claimType: 1 as const }];
  const stageItems = ["2026-01-03", "2026-01-20", "2026-03-02", "2026-03-15"].map((date, index) => ({ evidenceId: `e${index}`, companyId: "acme", date, stage: index < 2 ? "problem_identification" : "supplier_selection" }));
  const off = buildTimelineLayout({ now, companies, events: [], signals, stageItems, filters: filters() });
  assert.equal(off.lanes.flatMap((lane) => lane.points).length, 0);
  const on = buildTimelineLayout({ now, companies, events: [], signals, stageItems, filters: filters({ showSignals: true, showStages: true }) });
  const acme = on.lanes.find((lane) => lane.id === "acme")!;
  same(acme.points.map((point) => point.kind), ["stage", "signal"]);
  assert.match(acme.points[1].detail ?? "", /5 pages/);
  assert.equal(on.lanes.find((lane) => lane.id === "us")!.points.length, 0);
});

test("chat-selected excerpts persist confidential cited proposals, partial review, supported edits and Timeline handoff", async () => {
  const { mf, db, repository, events, make } = await openWorkspace();
  try {
    const texts = [
      "Acme released the new Atlas product on 12 March 2026 for all enterprise users.",
      "The regulation was published on 2 April 2026 and becomes effective on 1 January 2027.",
      "Acme pricing changes take effect in September 2026 across all enterprise plans.",
      "The next consultation deadline is in June but no year has been published yet.",
      ...Array.from({ length: 4 }, (_, i) => `Acme enterprise product documentation explains the security controls in detail ${i}.`),
    ];
    const selected = [];
    for (const [index, content] of texts.entries()) {
      const id = `chat-${index}`;
      const full = `${content}\n\nUnselected source content announced a merger on 1 February 2025 to all customers.`;
      await db.prepare(`INSERT INTO ci_evidence (id, company_id, title, canonical_url, published_at, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
        VALUES (?, 'acme', 'Chat source', 'https://acme.example/news', '2026-04-02', '2026-10-19', ?, ?, ?, ?)`).bind(id, full, full, id, id).run();
      selected.push(deriveStatements([{ id, companyId: "acme", companyName: "Acme", title: "Chat source", content: full }])[0]);
    }
    const resolved = await resolveChatSelection({ statementIds: selected.map((statement) => statement.id), scope: "acme" }, repository);
    assert.equal(resolved.statements.length, 8);
    let output = { events: [
      candidate({ evidence: [{ evidenceId: "chat-0", evidenceSpanId: `${selected[0].id}:chat` }] }),
      candidate({ eventType: "regulation_published", eventDate: "2026-04-02", description: "Regulation published", evidence: [{ evidenceId: "chat-1", evidenceSpanId: `${selected[1].id}:chat` }] }),
      candidate({ eventType: "regulation_effective", eventDate: "2027-01-01", description: "Regulation takes effect", evidence: [{ evidenceId: "chat-1", evidenceSpanId: `${selected[1].id}:chat` }] }),
      candidate({ eventType: "pricing_change", eventDate: "2026-09", datePrecision: "month", evidence: [{ evidenceId: "chat-2", evidenceSpanId: `${selected[2].id}:chat` }] }),
      candidate({ eventType: "partnership", eventDate: "2026-04-02", evidence: [{ evidenceId: "chat-3", evidenceSpanId: `${selected[3].id}:chat` }] }),
      candidate({ eventDate: "June", evidence: [{ evidenceId: "chat-3", evidenceSpanId: `${selected[3].id}:chat` }] }),
      candidate({ evidence: [{ evidenceId: "ev-1", evidenceSpanId: "ev-1:span-001" }] }),
    ] };
    const requests: Record<string, unknown>[] = [];
    const service = make({ execute: async (request: Record<string, unknown> & { taskId: string }) => { requests.push(request); return completed(output).execute(request); } });
    const requestId = "12345678-1234-1234-1234-123456789012";
    const run = await service.extractChatEvents("acme", resolved.statements, "What dates matter?", requestId);
    const replay = await service.extractChatEvents("acme", resolved.statements, "What dates matter?", requestId);
    assert.equal(replay.operationId, run.operationId);
    assert.equal(requests.length, 1, "replayed requests do not spend another model call");
    assert.equal((await service.chatEventResult("us", requestId)).status, "not_started", "another organisation cannot read this result");
    assert.equal(requests[0].dataSensitivity, "confidential");
    assert.equal(requests[0].maxCostUsd, 0.08);
    assert.equal((requests[0].input as { evidence: unknown[] }).evidence.length, 8, "chat does not silently truncate to the profile scan's six-document limit");
    assert.equal(JSON.stringify(requests[0].input).includes("Unselected source"), false);
    assert.equal(JSON.stringify(requests[0].input).includes('"publishedAt":null'), true);
    assert.equal(run.status, "proposed");
    assert.equal(run.candidates.length, 4);
    same(run.rejections.map((item) => item.code), ["DATE_NOT_IN_EVIDENCE", "INVALID_DATE", "UNKNOWN_EVIDENCE_SPAN"]);
    assert.equal((await events.listEvents({ states: ["accepted"] })).length, 0, "saving a proposal is not acceptance");
    assert.equal((await service.listEventCandidateSets("acme"))[0].items.length, 4);
    assert.equal(run.candidates.every((item) => item.manualNote?.includes("What dates matter?")), true);
    for (const item of run.candidates) assert.ok(selected.some((statement) => item.citations.every((citation) => citation.evidenceId === statement.evidenceId && citation.excerpt === statement.text)));
    const month = run.candidates.find((item) => item.datePrecision === "month")!;
    const release = run.candidates.find((item) => item.eventType === "release")!;
    const effective = run.candidates.find((item) => item.eventType === "regulation_effective")!;
    const publication = run.candidates.find((item) => item.eventType === "regulation_published")!;
    await assert.rejects(service.reviewEventCandidates("acme", run.operationId, { itemIds: [month.id], decisions: [{ itemId: month.id, decision: "edit", editedValue: "Pricing changed", editedEvent: { eventDate: "2026-09-01", datePrecision: "day", eventType: "pricing_change" } }] }), /must be stated in a supporting excerpt/);
    assert.equal((await events.getEvent(month.id))?.state, "proposed");
    const edited = await service.reviewEventCandidates("acme", run.operationId, { itemIds: [month.id], decisions: [{ itemId: month.id, decision: "edit", editedValue: "New enterprise pricing", editedEvent: { eventDate: "2026-09", datePrecision: "month", eventType: "pricing_change" } }] });
    assert.equal(edited.edited.length, 1);
    const replacement = await events.getEvent(edited.edited[0]);
    assert.equal(replacement?.datePrecision, "month");
    assert.equal(replacement?.supersedesId, month.id);
    assert.equal((await repository.getOperation(run.operationId))?.state, "awaiting_review", "partial review leaves remaining proposals queued");
    await service.reviewEventCandidates("acme", run.operationId, { itemIds: [release.id], decisions: [{ itemId: release.id, decision: "reject", reasonCode: "irrelevant" }] });
    await service.reviewEventCandidates("acme", run.operationId, { itemIds: [effective.id, publication.id], decisions: [{ itemId: effective.id, decision: "accept" }, { itemId: publication.id, decision: "accept" }] });
    assert.equal((await repository.getOperation(run.operationId))?.state, "succeeded");
    await assert.rejects(service.reviewEventCandidates("acme", run.operationId, { itemIds: [effective.id], decisions: [{ itemId: effective.id, decision: "accept" }] }), /pending events/);
    const recovered = await service.chatEventResult("acme", requestId);
    assert.equal(recovered.status, "reviewed");
    assert.equal(recovered.candidates.filter((event) => event.state === "accepted").length, 3);
    assert.equal(recovered.candidates.find((event) => event.id === release.id)?.state, "rejected");
    assert.equal(recovered.candidates.find((event) => event.id === edited.edited[0])?.description, "New enterprise pricing");
    assert.equal(recovered.candidates.some((event) => event.id === month.id), false, "recover the correction, not its superseded proposal");
    assert.equal(requests.length, 1, "status recovery never invokes AI");
    const stored = await events.listEvents({ states: ["accepted"] });
    assert.equal(stored.length, 3);
    const layout = buildTimelineLayout({ now, companies, events: stored, filters: filters() });
    assert.equal(layout.lanes.flatMap((lane) => lane.points).some((point) => point.id === effective.id && point.future), true);
    output = { events: [candidate({ eventType: "regulation_effective", eventDate: "2027-01-01", description: "Regulation takes effect", evidence: [{ evidenceId: "chat-1", evidenceSpanId: `${selected[1].id}:chat` }] })] };
    const repeated = await service.extractChatEvents("acme", resolved.statements, "Same dates?");
    assert.equal(repeated.candidates.length, 0);
    same(repeated.rejections.map((item) => item.code), ["DUPLICATE_EVENT"]);
  } finally { await mf.dispose(); }
});

test("chat event API revalidates scope, statement dismissal, approval and provider failures without accepting anything", async () => {
  const { mf, db, repository, make, events } = await openWorkspace();
  try {
    const content = "Acme releases its new enterprise product on 12 March 2026 for all users.";
    await db.prepare(`INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash) VALUES ('api-chat', 'acme', 'Chat', '2026-03-12', ?, ?, 'api-o', 'api-n')`).bind(content, content).run();
    let calls = 0;
    const service = make({ execute: async () => { calls++; return { status: "unresolved", unresolvedReason: "Provider unavailable; retry later.", failureCode: "PROVIDER_UNAVAILABLE", attempts: [] }; } });
    const endpoint = loadServerModule<typeof import("../app/api/v1/competitive-intelligence/chat/events/route")>("app/api/v1/competitive-intelligence/chat/events/route.ts", {
      "@/lib/competitive-intelligence/http": { ciErrorResponse, readRequestObject, validRequestId },
      "@/lib/competitive-intelligence/chat-selection": { resolveChatSelection },
      "@/lib/competitive-intelligence/repository": { getCiRepository: () => repository },
      "@/lib/competitive-intelligence/event-service-server": { getEventService: () => service },
      "@/lib/competitive-intelligence/types": { CiValidationError },
    });
    const post = (patch: Record<string, unknown> = {}) => endpoint.POST(new Request("https://test/chat/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "Find dates", statementIds: ["api-chat#0"], scope: "acme", approved: true, ...patch }) }));
    assert.equal((await post({ requestId: "invalid" })).status, 400);
    assert.equal((await endpoint.GET(new Request("https://test/chat/events?requestId=invalid&companyId=acme"))).status, 400);
    assert.equal((await post({ approved: false })).status, 400);
    assert.equal((await post({ scope: "us" })).status, 409);
    assert.equal((await post({ statementIds: ["forged#0"] })).status, 409);
    assert.equal((await post({ statementIds: Array(121).fill("api-chat#0") })).status, 400);
    assert.equal(calls, 0);
    const requestId = "12345678-1234-1234-1234-123456789012";
    const response = await post({ requestId });
    assert.equal(response.status, 200);
    const recovery = await endpoint.GET(new Request(`https://test/chat/events?requestId=${requestId}&companyId=acme&companyId=us`));
    assert.equal(recovery.headers.get("Cache-Control"), "no-store");
    same((await recovery.json() as { sets: { status: string }[] }).sets.map((set) => set.status), ["unresolved", "not_started"]);
    assert.equal((await post({ requestId })).status, 200);
    assert.equal(calls, 1, "a failed request also requires an explicit new attempt identity to run AI again");
    const body = await response.json() as { sets: { status: string; reason: string }[] };
    assert.equal(body.sets[0].status, "unresolved");
    assert.match(body.sets[0].reason, /Provider unavailable/);
    assert.equal((await events.listEvents()).length, 0);
    await db.prepare("INSERT INTO ci_statement_dismissals (statement_id, evidence_id, text, archived_at) VALUES ('api-chat#0', 'api-chat', ?, 'now')").bind(content).run();
    assert.equal((await post()).status, 409);
    await db.prepare("UPDATE ci_companies SET status = 'archived' WHERE id = 'acme'").run();
    assert.equal((await post()).status, 409);
    assert.equal(calls, 1);
  } finally { await mf.dispose(); }
});

test("event review validates every edit before writing any earlier accept decision", async () => {
  const { mf, events, make } = await openWorkspace();
  try {
    const service = make(completed({ events: [candidate({}), candidate({ eventType: "pricing_change", eventDate: "2026-09", datePrecision: "month", evidence: [ref("ev-1", 2)] })] }));
    const run = await service.extractEvents("acme");
    const pending = await events.listEvents({ operationId: run.operationId, states: ["proposed"] });
    await assert.rejects(events.acceptWithCorrection(pending[0].id, { ...pending[0], id: "broken-correction", state: "accepted", supersedesId: pending[0].id, description: "" }, now.toISOString()), /CHECK/);
    assert.equal((await events.getEvent(pending[0].id))?.state, "proposed", "failed correction rolls back acceptance");
    await assert.rejects(service.reviewEventCandidates("acme", run.operationId, { decisions: [{ itemId: pending[0].id, decision: "accept" }, { itemId: pending[1].id, decision: "edit", editedValue: " " }] }), /edited description/);
    assert.equal((await events.listEvents({ states: ["accepted"] })).length, 0);
    await assert.rejects(service.reviewEventCandidates("acme", run.operationId, { decisions: [{ itemId: pending[0].id, decision: "accept" }, { itemId: pending[1].id, decision: "edit", editedValue: 5 }] }), /text edit/);
    assert.equal((await events.listEvents({ states: ["proposed"] })).length, 2);
  } finally { await mf.dispose(); }
});

test("chat extraction keeps dated window boundaries distinct and atomically deduplicates competing proposal inserts", async () => {
  const { mf, db, repository, events, make } = await openWorkspace();
  try {
    const content = "The consultation runs from September 2027 through December 2027 for all interested organisations.";
    await db.prepare(`INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash) VALUES ('window-chat', 'acme', 'Window', '2026-10-19', ?, ?, 'window-o', 'window-n')`).bind(content, content).run();
    const selected = (await resolveChatSelection({ statementIds: ["window-chat#0"], scope: "acme" }, repository)).statements;
    const source = [{ evidenceId: "window-chat", evidenceSpanId: "window-chat#0:chat" }];
    const service = make(completed({ events: [
      candidate({ eventDate: "2027-09", datePrecision: "month", eventType: "other", description: "Consultation opens", context: "Start of the September-December 2027 consultation window.", evidence: source }),
      candidate({ eventDate: "2027-12", datePrecision: "month", eventType: "other", description: "Consultation closes", context: "End of the same consultation window.", evidence: source }),
    ] }));
    const run = await service.extractChatEvents("acme", selected, "Find consultation window boundaries");
    assert.equal(run.candidates.length, 2);
    same(run.candidates.map((item) => [item.eventDate, item.datePrecision]).sort(), [["2027-09-01", "month"], ["2027-12-01", "month"]]);
    const original = run.candidates[0];
    const copy = (id: string) => ({ ...original, id, supersedesId: null });
    await Promise.all([
      events.insertEvents([copy("competing-1")], { deduplicate: true }),
      events.insertEvents([copy("competing-2")], { deduplicate: true }),
    ]);
    assert.equal((await events.listEvents({ ids: ["competing-1", "competing-2"] })).length, 0);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM ci_event_evidence WHERE event_id IN ('competing-1','competing-2')").first<{ n: number }>())?.n, 0, "a skipped duplicate has no orphan citations");
    await service.reviewEventCandidates("acme", run.operationId, { decisions: run.candidates.map((item) => ({ itemId: item.id, decision: "accept" })) });
    const points = buildTimelineLayout({ now, companies, events: await events.listEvents({ states: ["accepted"] }), filters: filters() }).lanes.flatMap((lane) => lane.points);
    assert.equal(points.filter((point) => point.span && point.future).length, 2);
    const other = { ...original, eventType: "market_event" as const };
    await Promise.all([
      events.insertEvents([{ ...other, id: "fresh-competing-1" }], { deduplicate: true }),
      events.insertEvents([{ ...other, id: "fresh-competing-2" }], { deduplicate: true }),
    ]);
    assert.equal((await events.listEvents({ ids: ["fresh-competing-1", "fresh-competing-2"] })).length, 1, "atomic insert guards competing extraction snapshots too");
  } finally { await mf.dispose(); }
});

test("Timeline deep links focus accepted/proposed events beyond Now, widen conflicting filters and explain unavailable scope", async () => {
  let canvas: { initialEventId?: string; layout: ReturnType<typeof buildTimelineLayout> } | undefined;
  const target = event({ id: "focused", eventDate: "2029-06-01", state: "proposed" });
  const { TimelineTab } = loadServerModule<typeof import("../app/(rail)/context/timeline-tab")>("app/(rail)/context/timeline-tab.tsx", {
    "next/link": ({ children }: { children: React.ReactNode }) => children,
    "../../../components/rail/timeline/timeline-canvas": { TimelineCanvas: (props: NonNullable<typeof canvas>) => { canvas = props; return createElement("div", {}, "Canvas"); } },
    "../../../lib/competitive-intelligence/repository": { getCiRepository: () => ({ listCompanies: async () => [{ id: "acme", name: "Acme", isSelf: false, category: "competitor", status: "active" }] }) },
    "../../../lib/competitive-intelligence/events-repository": { getEventRepository: () => ({ listEvents: async ({ companyIds }: { companyIds: string[] }) => companyIds.includes("acme") ? [target] : [], listTrends: async () => [], getEvent: async (id: string) => id === "rejected-one" ? event({ id: "rejected-one", companyId: "acme", description: "Acme opens a Paris office", state: "rejected" }) : null }) },
  });
  const html = renderToStaticMarkup(await TimelineTab({ params: { scope: "acme", event: "focused", types: "funding", state: "accepted", window: "90d" } }));
  assert.match(html, /filters were widened to reveal it/);
  assert.equal(canvas?.initialEventId, "focused");
  const point = canvas?.layout.lanes.flatMap((lane) => lane.points).find((item) => item.id === target.id);
  assert.ok(point?.future && point.end < canvas!.layout.totalDays);
  const unavailable = renderToStaticMarkup(await TimelineTab({ params: { scope: "none", event: "focused" } }));
  assert.match(unavailable, /not available in the current company scope/);
  assert.equal(canvas?.initialEventId, undefined);
  // A rejected event says what happened to it, in the same words as every other Reject.
  const rejected = renderToStaticMarkup(await TimelineTab({ params: { scope: "acme", event: "rejected-one" } }));
  assert.match(rejected, /Rejected: “Acme opens a Paris office” is not on the Timeline\. The decision is kept in history\./);
});

  test("A08 regulatory capture -> exact Statements -> cited reading -> reviewed dates/Signals retains one source and independent triage", async () => {
    const { mf, db, repository, events, make } = await openWorkspace();
    try {
      const text = "The regulator published the enterprise reporting rule on 12 October 2026 for public consultation.\n\nThe enterprise reporting rule takes effect on 1 April 2027 for the organisations described in the publication.";
      let sequence = 0;
      const Service = loadCiService();
      const capture = new Service({ repository, now: () => now, id: () => `reg-flow-${++sequence}` });
      const input = { companyId: "reg", title: "Enterprise reporting rule", content: text, originalUrl: "https://reg.example.com/rules", publishedAt: "2026-10-12", isOfficialSource: true };
      const saved = await capture.capturePlainText(input);
      const evidenceId = saved.evidenceId;
      const updates = await repository.listGovernanceUpdates();
      assert.equal(updates[0].evidenceId, evidenceId);
      assert.equal(updates[0].reviewStatus, "new");
      const scopeCompanies = (await repository.listCompanies()).map(toScopeCompany);
      const companyIds = knowledgeCompanyIds("acme", scopeCompanies);
      const sourcePage = await repository.listStatementSourcesPage({ companyIds, evidenceIds: [evidenceId] });
      assert.equal(sourcePage.total, 1);
      const selected = deriveStatements(sourcePage.items);
      assert.equal(selected.length, 2);
      assert.equal(selected.every((statement) => statement.companyId === "reg"), true);
      const body = { scope: "acme", marketContext: true, statementIds: selected.map((statement) => statement.id) };
      const reconstructed = await resolveChatSelection(body, repository);
      const answer = await answerEvidenceQuestion("When was it published and when does it apply?", reconstructed.statements, {
        router: completed({ answer: "Published 12 October 2026; effective 1 April 2027.", citations: selected.map((statement) => statement.id) }) as never,
      });
      assert.equal(answer.status, "completed");
      same(answer.citations, selected.map((statement) => statement.id));
      await assert.rejects(resolveChatSelection({ ...body, marketContext: false }, repository), /outside the company scope/);
      await assert.rejects(resolveChatSelection({ ...body, marketContext: "false" }, repository), /include regulatory market context/);
      const service = make(completed({ events: [
        candidate({ eventType: "regulation_published", eventDate: "2026-10-12", description: "Reporting rule published", evidence: [{ evidenceId, evidenceSpanId: `${selected[0].id}:chat` }] }),
        candidate({ eventType: "regulation_effective", eventDate: "2027-04-01", description: "Reporting rule effective", evidence: [{ evidenceId, evidenceSpanId: `${selected[1].id}:chat` }] }),
      ] }));
      const endpoint = loadServerModule<typeof import("../app/api/v1/competitive-intelligence/chat/events/route")>("app/api/v1/competitive-intelligence/chat/events/route.ts", {
        "@/lib/competitive-intelligence/http": { ciErrorResponse, readRequestObject },
        "@/lib/competitive-intelligence/chat-selection": { resolveChatSelection },
        "@/lib/competitive-intelligence/repository": { getCiRepository: () => repository },
        "@/lib/competitive-intelligence/event-service-server": { getEventService: () => service },
        "@/lib/competitive-intelligence/types": { CiValidationError },
      });
      const response = await endpoint.POST(new Request("https://test/chat/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, approved: true, question: "Find publication and effective dates" }) }));
      assert.equal(response.status, 200);
      const result = await response.json() as { sets: { operationId: string; candidates: CiEvent[] }[] };
      const set = result.sets[0];
      assert.equal(set.candidates.length, 2);
      assert.equal((await events.listEvents({ companyIds: ["reg"], states: ["accepted"] })).length, 0);
      for (const reviewStatus of ["assessed", "archived", "new"] as const) {
        await repository.setEvidenceReviewState({ evidenceId, reviewStatus, now: now.toISOString() });
        assert.equal((await resolveChatSelection(body, repository)).statements.length, 2, "triage status never suppresses preserved facts");
        assert.equal((await events.listEvents({ companyIds: ["reg"], states: ["accepted"] })).length, 0, "triage never accepts a date");
      }
      await service.reviewEventCandidates("reg", set.operationId, { decisions: set.candidates.map((item) => ({ itemId: item.id, decision: "accept" })) });
      const accepted = await events.listEvents({ companyIds, states: ["accepted"] });
      assert.equal(accepted.length, 2);
      const layout = buildTimelineLayout({ now, companies, events: accepted, filters: filters() });
      assert.equal(layout.lanes[0].points.length, 2);
      assert.equal(layout.lanes[0].points.some((point) => point.future && point.date === "2027-04-01"), true);
      assert.equal(layout.lanes.find((lane) => lane.id === "acme")?.points.length, 0, "no regulation is duplicated into a selected company's lane");
      assert.equal(buildTimelineLayout({ now, companies, events: accepted, filters: filters({ marketContext: false }) }).eventCount, 0);
      let canvasEvents: CiEvent[] = [];
      const { TimelineTab } = loadServerModule<typeof import("../app/(rail)/context/timeline-tab")>("app/(rail)/context/timeline-tab.tsx", {
        "../../../components/rail/timeline/timeline-canvas": { TimelineCanvas: ({ events }: { events: CiEvent[] }) => { canvasEvents = events; return createElement("div", {}, "Canvas"); } },
        "../../../lib/competitive-intelligence/repository": { getCiRepository: () => repository },
        "../../../lib/competitive-intelligence/events-repository": { getEventRepository: () => events },
      });
      renderToStaticMarkup(await TimelineTab({ params: { scope: "acme", source: evidenceId } }));
      assert.equal(canvasEvents.length, 2, "the real Timeline loader includes source-linked regulatory dates alongside a competitor subset");
      renderToStaticMarkup(await TimelineTab({ params: { scope: "acme", source: evidenceId, market: "0" } }));
      assert.equal(canvasEvents.length, 0);
      renderToStaticMarkup(await TimelineTab({ params: { scope: "acme", source: "missing" } }));
      assert.equal(canvasEvents.length, 0, "the source filter applies before event loading");
      const signal = await runSignalExtraction("reg", {
        store: repository.signals, getCompany: (id) => repository.getCompany(id),
        evidence: [{ id: evidenceId, title: input.title, canonicalUrl: input.originalUrl, normalizedContent: text }],
        router: completed({ signalCandidates: [{ statement: selected[1].text, claimType: 1, confidence: 90, rationale: "Explicit regulatory text.", relations: [], matchesSignalId: null, evidenceReferences: [{ evidenceId, evidenceSpanId: `${evidenceId}:span-002`, sourceUrl: input.originalUrl }] }] }) as never,
        now: () => now, id: () => `reg-signal-${++sequence}`,
      });
      assert.equal(signal.candidateCount, 1);
      assert.equal((await repository.signals.listSignals({ evidenceId })).length, 0);
      const pending = await repository.signals.listProposedSignalsForSet("reg", signal.operationId);
      await reviewSignalCandidates(repository.signals, { companyId: "reg", setId: signal.operationId, decisions: [{ itemId: pending[0].id, decision: "accept" }], now: () => now, id: () => `reg-review-${++sequence}` });
      const linkedSignals = await repository.signals.listSignals({ companyIds, evidenceId });
      assert.equal(linkedSignals.length, 1);
      assert.equal((await repository.signals.listSignals({ companyIds: knowledgeCompanyIds("acme", scopeCompanies, false), evidenceId })).length, 0);
      assert.equal((await repository.signals.listSignals({ id: linkedSignals[0].id })).length, 1);
      assert.equal((await repository.signals.listSignals({ evidenceId: "missing" })).length, 0);
      const connections = await loadRegulatoryConnections(repository, events, "reg", evidenceId);
      assert.equal(connections.statementCount, 2);
      assert.equal(connections.events.length, 2);
      assert.equal(connections.signals.length, 1);
      assert.equal(connections.events.every((event) => event.state === "accepted"), true);
      const html = renderToStaticMarkup(createElement(RegulatoryKnowledgeLinks, { companyId: "reg", evidenceId, connections, scope: "acme" }));
      assert.match(html, /market=1&amp;scope=acme/);
      assert.match(html, /2 accepted events/);
      assert.match(html, /Dataset update \/ triage/);
      const duplicate = await capture.capturePlainText(input);
      assert.equal(duplicate.duplicateOfId, evidenceId);
      assert.equal((await repository.listGovernanceUpdates()).filter((item) => item.companyId === "reg").length, 1);
      assert.equal((await repository.listStatementSources({ companyIds: ["reg"] })).length, 1);
      assert.equal((await repository.listEvidencePage({ evidenceId })).total, 1);
      assert.equal((await repository.listEvidencePage({ evidenceId: "missing" })).total, 0);
      assert.equal((await events.listEvents({ evidenceId: duplicate.evidenceId })).length, 0);
      await repository.archiveEvidence(evidenceId, now.toISOString());
      await assert.rejects(resolveChatSelection(body, repository), /unavailable/);
      assert.equal((await repository.listGovernanceUpdates()).length, 0);
      assert.equal((await events.listEvents({ evidenceId, states: ["accepted"] })).length, 2, "source archive does not erase reviewed event history");
      await repository.restoreEvidence(evidenceId);
      assert.equal((await resolveChatSelection(body, repository)).statements.length, 2);
      await db.prepare("UPDATE ci_companies SET status = 'archived' WHERE id = 'reg'").run();
      await assert.rejects(resolveChatSelection(body, repository), /unavailable/);
      assert.equal((await events.listEvents({ evidenceId, states: ["accepted"] })).length, 0);
      assert.equal((await events.listEvents({ evidenceId, states: ["accepted"], includeArchived: true })).length, 2);
      renderToStaticMarkup(await TimelineTab({ params: { scope: "acme", source: evidenceId, showArchived: "1" } }));
      assert.equal(canvasEvents.length, 2);
      const archived = await loadRegulatoryConnections(repository, events, "reg", evidenceId);
      const archivedHtml = renderToStaticMarkup(createElement(RegulatoryKnowledgeLinks, { companyId: "reg", evidenceId, connections: archived, scope: "acme" }));
      assert.match(archivedHtml, /showArchived=1/);
      assert.match(archivedHtml, /archived regulator history/);
    } finally { await mf.dispose(); }
  });

  test("A08 Context insight retrieval includes/hides regulator knowledge independently of the competitor matrix", async () => {
    const { mf, db, repository } = await openWorkspace();
    try {
      await db.prepare("INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash) VALUES ('reg-insight-e', 'reg', 'Rule', 'now', 'Rule', 'Rule', 'reg-o', 'reg-n')").run();
      await db.prepare("INSERT INTO ci_analyses (id, company_id, evidence_id, status, instruction_version, schema_version, analysis_version, generated_at) VALUES ('reg-analysis', 'reg', 'reg-insight-e', 'completed', 'v', 'v', 'v', 'now')").run();
      await db.prepare(`INSERT INTO ci_insights (id, company_id, analysis_id, title, summary, strategic_importance, relevance, confidence, novelty, recency, evidence_quality, final_score, ranking_policy_version, rationale, generated_at) VALUES ('reg-insight', 'reg', 'reg-analysis', 'Reporting rule', 'Regulatory context', 1,1,1,1,1,1,90,'v','r','now')`).run();
      const { loadContextData } = loadServerModule<typeof import("../lib/competitive-intelligence/context-data")>("lib/competitive-intelligence/context-data.ts", { "./repository": { getCiRepository: () => repository } });
      const included = await loadContextData({ scope: "acme" });
      assert.equal(included.insightPage.total, 1);
      assert.equal(included.insights[0].companyId, "reg");
      assert.equal(included.matrix.columns.some((column) => column.id === "reg"), false);
      assert.equal((await loadContextData({ scope: "acme", marketContext: false })).insightPage.total, 0);
      assert.equal((await loadContextData({ marketContext: false })).insights.length, 0);
    } finally { await mf.dispose(); }
  });


test("concurrent chat requests share one extraction and stale progress can be retrieved without restarting it", async () => {
  const { mf, repository, make } = await openWorkspace();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reportStarted!: () => void;
  const started = new Promise<void>((resolve) => { reportStarted = resolve; });
  let pending: Promise<unknown> | undefined;
  try {
    let calls = 0;
    const service = make({ execute: async (request: { taskId: string }) => {
      calls++; reportStarted(); await gate; return completed({ events: [] }).execute(request);
    } });
    const selected = deriveStatements([{ id: "ev-1", companyId: "acme", companyName: "Acme", title: "News", content: docs[0].normalizedContent }]);
    const requestId = "aaaaaaaa-1234-1234-1234-123456789012";
    const first = service.extractChatEvents("acme", selected, "Find dates", requestId);
    pending = first;
    await started;
    const duplicate = await service.extractChatEvents("acme", selected, "Find dates", requestId);
    assert.equal(duplicate.status, "running");
    assert.equal(calls, 1);
    await repository.updateOperation(duplicate.operationId, { heartbeatAt: "2026-10-19T11:00:00.000Z" });
    const stale = await service.chatEventResult("acme", requestId);
    assert.equal(stale.status, "unresolved");
    assert.match(stale.reason ?? "", /stopped reporting progress/);
    assert.equal(calls, 1);
    release();
    assert.equal((await first).status, "none");
    assert.equal((await service.chatEventResult("acme", requestId)).status, "none");
    assert.equal((await service.extractChatEvents("acme", selected, "Find dates", requestId)).status, "none");
    assert.equal(calls, 1);
  } finally { release(); await pending; await mf.dispose(); }
});
