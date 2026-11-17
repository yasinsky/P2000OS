import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { D1ExtractionLedger, selectDelta, unitIdFor } from "../lib/competitive-intelligence/extraction-delta";

const now = new Date("2026-11-17T10:00:00.000Z");
const span = (evidenceId: string, n: number, text: string) => ({ evidenceId, evidenceSpanId: `${evidenceId}:span-${String(n).padStart(3, "0")}`, text });

test("selectDelta drops read lines and page chrome, keeps short lines and original span ids", () => {
  const read = "Atlas 4 ships on 12 March 2026 with a new reporting engine.";
  const chrome = "Subscribe to our newsletter for product updates every month.";
  const spans = [span("e", 1, read), span("e", 2, chrome), span("e", 3, "Pricing"), span("e", 4, "Acme raised a Series C in October 2026, led by Northwind.")];
  const out = selectDelta(spans, new Set([unitIdFor(read), unitIdFor("Pricing")]), new Set([unitIdFor(chrome)]));
  assert.deepEqual(out.fresh.map((item) => item.evidenceSpanId), ["e:span-003", "e:span-004"], "short lines are never skipped");
  assert.deepEqual([out.skippedProcessed, out.skippedChrome], [1, 1]);
  assert.equal(out.freshUnitIds[1], unitIdFor(spans[3].text));

  // With nothing substantial new, short lines alone are not worth a model call.
  const onlyShort = selectDelta([span("e", 1, read), span("e", 2, "Pricing"), span("e", 3, "Contact us")], new Set([unitIdFor(read)]), new Set());
  assert.deepEqual([onlyShort.fresh.length, onlyShort.skippedShort, onlyShort.skippedProcessed], [0, 2, 1]);
  // A short line travels only with a new substantial line from its own page.
  const mixed = selectDelta([span("a", 1, "Pricing"), span("b", 1, "Contact us"), span("b", 2, "Acme raised a Series C in October 2026, led by Northwind.")], new Set(), new Set());
  assert.deepEqual(mixed.fresh.map((item) => item.evidenceSpanId), ["b:span-001", "b:span-002"]);
  assert.equal(mixed.skippedShort, 1);
});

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
  const repository = new D1CompetitiveIntelligenceRepository(db);
  const events = new eventsModule.D1EventRepository(db);
  await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, is_self) VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.example.com/', '[]', '[]', 0)").run();
  let counter = 0;
  const calls: string[][] = [];
  let mode: "events" | "unresolved" = "events";
  const router = {
    execute: async (request: { taskId: string; input: { evidence: Array<{ evidenceId: string; spans: Array<{ evidenceSpanId: string; text: string }> }> } }) => {
      const sent = request.input.evidence.flatMap((item) => item.spans);
      calls.push(sent.map((item) => item.evidenceSpanId));
      if (mode === "unresolved") {
        return { taskId: request.taskId, status: "unresolved", unresolvedReason: "down", failureCode: "NO_ELIGIBLE_MODEL", attempts: [], validation: { passed: false, checks: [] }, routing: { policyVersion: "t", reasonCode: "", explanation: "" }, usage: { latencyMs: 0 } };
      }
      const hit = sent.find((item) => item.text.includes("Series C"));
      return {
        taskId: request.taskId, status: "completed", attempts: [{}], validation: { passed: true, checks: [] }, routing: { policyVersion: "t", reasonCode: "", explanation: "" }, usage: { latencyMs: 1 },
        selectedProviderId: "fake", selectedModelId: "fake-1",
        output: { events: hit ? [{
          eventType: "funding", appearanceRole: null, eventDate: "2026-10-05", datePrecision: "day", description: "Acme raised a Series C", context: null, confidence: 80, rationale: "stated",
          evidence: [{ evidenceId: hit.evidenceSpanId.split(":")[0], evidenceSpanId: hit.evidenceSpanId }],
        }] : [] },
      };
    },
  };
  const service = new CiEventService({ repository, events, router: router as never, now: () => now, id: () => `id-${++counter}` } as never);
  const addEvidence = (id: string, lines: string[]) => db.prepare(`INSERT INTO ci_evidence (id, company_id, title, canonical_url, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
    VALUES (?, 'acme', ?, ?, '2026-11-17T00:00:00.000Z', ?, ?, ?, ?)`).bind(id, id, `https://acme.example.com/${id}`, lines.join("\n\n"), lines.join("\n\n"), `${id}-o`, `${id}-n`).run();
  const ledgerCount = async () => (await db.prepare("SELECT COUNT(*) AS n FROM ci_extraction_ledger").first<{ n: number }>())!.n;
  return { mf, db, service, calls, addEvidence, ledgerCount, setMode: (value: typeof mode) => { mode = value; } };
}

const NEWS = ["Atlas 4 ships on 12 March 2026 with a new reporting engine.", "Our customers include banks, insurers and regulators across Europe.", "Pricing"];
const FUNDING = "Acme raised a Series C on 5 October 2026, led by Northwind Capital.";

test("a re-run reads only lines it has not read: no model call when nothing changed, only the new line when a page grew", async () => {
  const f = await open();
  try {
    await f.addEvidence("ev-1", NEWS);
    const first = await f.service.extractEvents("acme");
    assert.equal(first.status, "none");
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].length, 3);
    assert.equal(await f.ledgerCount(), 3);

    // Unchanged evidence: nothing to read, so no model call at all, even though a short line ("Pricing") is never "processed".
    const second = await f.service.extractEvents("acme");
    assert.equal(second.status, "none");
    assert.equal(f.calls.length, 1, "no model call");
    const op = await f.db.prepare("SELECT stage, message FROM ci_operations WHERE id = ?").bind(second.operationId).first<{ stage: string; message: string }>();
    assert.equal(op?.stage, "no_new_content");
    assert.match(op?.message ?? "", /Skipped 3 lines/);

    // A new capture repeats the old lines and adds one: only the new line (plus the short label next to it) is sent, and its citation resolves.
    await f.addEvidence("ev-2", [...NEWS, FUNDING]);
    const third = await f.service.extractEvents("acme");
    assert.equal(third.status, "proposed");
    assert.equal(third.proposed, 1);
    assert.deepEqual(f.calls[1], ["ev-2:span-003", "ev-2:span-004"], "only the unseen line and a short label reached the model");
    assert.equal(await f.ledgerCount(), 4);
  } finally {
    await f.mf.dispose();
  }
});

test("a failed run marks nothing as read, and the kill switch reads everything again", async () => {
  const f = await open();
  try {
    await f.addEvidence("ev-1", NEWS);
    f.setMode("unresolved");
    const failed = await f.service.extractEvents("acme");
    assert.equal(failed.status, "unresolved");
    assert.equal(await f.ledgerCount(), 0, "lines are not marked read after a failure");

    f.setMode("events");
    await f.service.extractEvents("acme");
    assert.equal(await f.ledgerCount(), 3);

    process.env.EVENT_DELTA_EXTRACTION = "off";
    try {
      await f.service.extractEvents("acme");
      assert.equal(f.calls.at(-1)?.length, 3, "kill switch: everything is sent again");
    } finally {
      delete process.env.EVENT_DELTA_EXTRACTION;
    }
  } finally {
    await f.mf.dispose();
  }
});

test("the ledger is scoped to the extraction version and ignores duplicates", async () => {
  const f = await open();
  try {
    const ledger = new D1ExtractionLedger(f.db);
    const ids = Array.from({ length: 40 }, (_, i) => `b${String(i).padStart(13, "0")}`);
    assert.equal(await ledger.mark("acme", "event_extraction", "1.0.0", ids.map((unitId) => ({ unitId, evidenceId: "ev-1" })), now.toISOString()), 40);
    await ledger.mark("acme", "event_extraction", "1.0.0", [{ unitId: ids[0], evidenceId: "ev-2" }], now.toISOString());
    assert.equal(await f.ledgerCount(), 40);
    assert.equal((await ledger.processed("acme", "event_extraction", "1.0.0", ids)).size, 40);
    assert.equal((await ledger.processed("acme", "event_extraction", "2.0.0", ids)).size, 0, "a new version re-reads everything");
    assert.equal((await ledger.processed("acme", "signals", "1.0.0", ids)).size, 0, "another task is unaffected");
  } finally {
    await f.mf.dispose();
  }
});
