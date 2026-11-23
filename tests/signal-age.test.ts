import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { describeSignalAge, signalAge, type SignalOccurrence } from "../lib/competitive-intelligence/signal-age";

const now = "2026-11-16T10:00:00.000Z";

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

const NOW = new Date("2026-11-23T12:00:00Z");
const occ = (over: Partial<SignalOccurrence> = {}): SignalOccurrence => ({
  evidenceId: "e1", publishedAt: null, retrievedAt: "2026-10-01T05:00:00Z", presence: "latest", confirmedAt: "2026-10-01T05:00:00Z", ...over,
});

test("a published date beats the first fetch; without one the age is a floor and says so", () => {
  const published = signalAge([occ({ publishedAt: "2025-09-01", retrievedAt: "2026-10-01T05:00:00Z" })], NOW);
  assert.equal(published.datedBy, "published");
  assert.equal(published.ageDays, 448);
  assert.equal(describeSignalAge(published), "Published 15 months ago");
  const observed = signalAge([occ({ retrievedAt: "2026-11-14T05:00:00Z", confirmedAt: "2026-11-14T05:00:00Z" })], NOW);
  assert.equal(observed.datedBy, "observed");
  assert.equal(describeSignalAge(observed), "First seen 9 days ago, possibly earlier");
  assert.equal(describeSignalAge(signalAge([], NOW)), "No date on record");
});

test("status: current while any cited page still says it, missing only when every cited page was re-fetched without it", () => {
  assert.equal(signalAge([occ({ presence: "still_present" }), occ({ presence: "gone" })], NOW).status, "current");
  assert.equal(signalAge([occ({ presence: "gone", confirmedAt: null }), occ({ presence: "gone", confirmedAt: null })], NOW).status, "missing");
  assert.equal(signalAge([occ({ presence: "gone", confirmedAt: null }), occ({ presence: "unknown", confirmedAt: null })], NOW).status, "unverified");
  const gone = signalAge([occ({ publishedAt: "2026-01-10", presence: "gone", confirmedAt: null })], NOW);
  assert.match(describeSignalAge(gone), /not in the latest capture of the page/);
  assert.equal(gone.lastConfirmedAt, null);
});

async function addSource(f: Fixture, id: string) {
  await f.db.prepare("INSERT INTO ci_sources (id, company_id, label, url, canonical_url) VALUES (?, 'acme', 'Pricing', 'https://acme.com/p', 'https://acme.com/p')").bind(id).run();
}
async function addVersion(f: Fixture, id: string, sourceId: string | null, version: number, retrievedAt: string, content: string, publishedAt: string | null = null, url = "https://acme.com/p") {
  await f.db.prepare(`INSERT INTO ci_evidence (id, company_id, source_id, version_number, original_url, canonical_url, title, retrieved_at, published_at, original_content, normalized_content, original_hash, normalized_hash)
    VALUES (?, 'acme', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, sourceId, version, url, url, id, retrievedAt, publishedAt, content, content, `${id}-o`, `${id}-n`).run();
}
async function addSignal(f: Fixture, id: string, evidence: Array<[string, string]>, state = "accepted") {
  await f.db.prepare("INSERT INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, state, created_at) VALUES (?, 'acme', ?, ?, 1, ?, ?)").bind(id, id, id, state, "2026-10-02T00:00:00Z").run();
  for (const [evidenceId, excerpt] of evidence) {
    await f.db.prepare("INSERT INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, is_occurrence, created_at) VALUES (?, ?, ?, ?, 0, ?)").bind(id, evidenceId, `${evidenceId}:s1`, excerpt, "2026-10-02T00:00:00Z").run();
  }
}

test("the read compares each cited version with the newest version of its source", async () => {
  const f = await open();
  try {
    const PRICE = "Acme pricing starts at $49 per seat for finance teams.";
    const SSO = "Enterprise plans include single sign-on for every seat.";
    await addSource(f, "src");
    await addVersion(f, "v1", "src", 1, "2026-09-01T05:00:00Z", `${PRICE}\n${SSO}`, "2025-06-01");
    await addVersion(f, "v2", "src", 2, "2026-11-01T05:00:00Z", `Acme pricing starts at $59 per seat for finance teams.\n${SSO}`);
    await addVersion(f, "up", null, 1, "2026-10-05T05:00:00Z", "A manual upload mentions the price: " + PRICE, null, "https://acme.com/upload");
    await addVersion(f, "web1", null, 1, "2026-10-06T05:00:00Z", `Profile scan page. ${SSO}`, null, "https://acme.com/about");
    await addVersion(f, "web2", null, 1, "2026-11-10T05:00:00Z", "Profile scan page, rewritten.", null, "https://acme.com/about");
    await addSignal(f, "about", [["web1", SSO]]);
    await addSignal(f, "price", [["v1", PRICE]]);
    await addSignal(f, "sso", [["v1", SSO]]);
    await addSignal(f, "manual", [["up", PRICE]]);
    await addSignal(f, "latest", [["v2", SSO]]);
    await addSignal(f, "rejected", [["v1", PRICE]], "rejected");
    const read = await f.ci.signals.listSignalOccurrences("acme");
    assert.deepEqual([...read.keys()].sort(), ["about", "latest", "manual", "price", "sso"], "only accepted and edited signals");
    const price = read.get("price")![0];
    assert.deepEqual([price.presence, price.confirmedAt, price.publishedAt], ["gone", null, "2025-06-01"]);
    assert.deepEqual([read.get("sso")![0].presence, read.get("sso")![0].confirmedAt], ["still_present", "2026-11-01T05:00:00Z"]);
    assert.equal(read.get("manual")![0].presence, "latest", "a page with one capture is its own newest version");
    assert.equal(read.get("about")![0].presence, "gone", "evidence without a source row is compared by page address");
    assert.equal(read.get("latest")![0].presence, "latest");
    assert.equal(signalAge(read.get("price")!, NOW).status, "missing");
    assert.equal(signalAge(read.get("sso")!, NOW).status, "current");
  } finally { await f.mf.dispose(); }
});
