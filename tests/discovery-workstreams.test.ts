import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1DiscoveryRepository, DiscoveryTransitionError } from "../lib/competitive-intelligence/discovery/repository";
import { isCovered, isWaiting, lanesNeedingStart, manualStepIsStale, nextState } from "../lib/competitive-intelligence/discovery/lifecycle";

const now = "2026-12-01T10:00:00.000Z";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  for (const [id, name, status] of [["acme", "Acme", "active"], ["old", "Old Co", "archived"]]) {
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES (?, ?, ?, 'competitor', ?, 'https://acme.com/', '[]', '[]', ?, ?)`).bind(id, name, id, status, now, now).run();
  }
  return { mf, db, repo: new D1DiscoveryRepository(db) };
}

test("lifecycle: the happy path for a monitored lane and for a manual one", () => {
  assert.equal(nextState("proposed", "propose"), "awaiting_confirm");
  assert.equal(nextState("awaiting_confirm", "confirm_monitor"), "monitoring");
  assert.equal(nextState("awaiting_confirm", "confirm_manual"), "awaiting_manual");
  assert.equal(nextState("awaiting_manual", "mail_arrived"), "awaiting_file");
  assert.equal(nextState("awaiting_file", "complete"), "done");
});

test("lifecycle: impossible moves are refused and dismissal is reversible", () => {
  assert.equal(nextState("done", "mail_arrived"), null);
  assert.equal(nextState("proposed", "confirm_monitor"), null);
  assert.equal(nextState("dismissed", "dismiss"), null);
  assert.equal(nextState("dismissed", "reopen"), "awaiting_confirm");
});

test("a dismissed lane counts as covered, not as waiting", () => {
  assert.equal(isCovered("dismissed"), true);
  assert.equal(isWaiting("dismissed"), false);
  assert.equal(isWaiting("awaiting_manual"), true);
  assert.equal(isCovered("awaiting_confirm"), false);
});

test("a manual step is out of date only after 30 days", () => {
  assert.equal(manualStepIsStale("awaiting_manual", "2026-11-10T00:00:00.000Z", now), false);
  assert.equal(manualStepIsStale("awaiting_manual", "2026-10-20T00:00:00.000Z", now), true);
  assert.equal(manualStepIsStale("monitoring", "2026-01-01T00:00:00.000Z", now), false);
});

test("lanes needing a start skip covered and already waiting lanes", () => {
  const lanes = lanesNeedingStart([{ lane: "release_notes", state: "monitoring" }, { lane: "customer_cases", state: "awaiting_confirm" }]);
  assert.deepEqual(lanes, ["gated_downloads"]);
});

test("ensure is idempotent and never overwrites a decision", async () => {
  const { mf, repo } = await open();
  try {
    const first = await repo.ensure({ companyId: "acme", lane: "release_notes", origin: "onboarding", now });
    assert.equal(first.created, true);
    await repo.transition(first.workstream.id, "propose", { now: "2026-12-01T10:01:00.000Z", proposal: [{ url: "https://acme.com/changelog" }] });
    const second = await repo.ensure({ companyId: "acme", lane: "release_notes", origin: "on_demand", now });
    assert.equal(second.created, false);
    assert.equal(second.workstream.id, first.workstream.id);
    assert.equal(second.workstream.state, "awaiting_confirm");
  } finally { await mf.dispose(); }
});

test("transitions write an event trail, and a stale second actor loses", async () => {
  const { mf, repo } = await open();
  try {
    const { workstream } = await repo.ensure({ companyId: "acme", lane: "gated_downloads", origin: "on_demand", now });
    await repo.transition(workstream.id, "propose", { now: "2026-12-01T10:01:00.000Z", proposal: [{ url: "https://acme.com/report" }] });
    await repo.transition(workstream.id, "confirm_manual", { now: "2026-12-01T10:02:00.000Z", chosen: [{ url: "https://acme.com/report" }], expectedSenderDomains: ["acme.com"] });
    await assert.rejects(repo.transition(workstream.id, "confirm_monitor", { now }), DiscoveryTransitionError);
    const events = await repo.events(workstream.id);
    assert.deepEqual(events.map((event) => event.kind), ["started", "propose", "confirm_manual"]);
    const saved = await repo.get(workstream.id);
    assert.deepEqual(saved?.expectedSenderDomains, ["acme.com"]);
    assert.equal(saved?.proposal.length, 1);
  } finally { await mf.dispose(); }
});

test("dismissing keeps a reason and reopening clears it; events are immutable", async () => {
  const { mf, db, repo } = await open();
  try {
    const { workstream } = await repo.ensure({ companyId: "acme", lane: "customer_cases", origin: "onboarding", now });
    const dismissed = await repo.transition(workstream.id, "dismiss", { now: "2026-12-01T10:03:00.000Z", dismissedReason: "not_published" });
    assert.equal(dismissed.state, "dismissed");
    assert.equal(dismissed.dismissedReason, "not_published");
    const reopened = await repo.transition(workstream.id, "reopen", { now: "2026-12-01T10:04:00.000Z" });
    assert.equal(reopened.state, "awaiting_confirm");
    assert.equal(reopened.dismissedReason, null);
    await assert.rejects(db.prepare("DELETE FROM ci_discovery_events").run());
  } finally { await mf.dispose(); }
});

test("waiting counts group by company and skip archived companies; snoozes wake up", async () => {
  const { mf, repo } = await open();
  try {
    const a = await repo.ensure({ companyId: "acme", lane: "release_notes", origin: "onboarding", now });
    const b = await repo.ensure({ companyId: "old", lane: "release_notes", origin: "onboarding", now });
    await repo.transition(a.workstream.id, "propose", { now: "2026-12-01T10:01:00.000Z" });
    await repo.transition(b.workstream.id, "propose", { now: "2026-12-01T10:01:00.000Z" });
    assert.deepEqual(await repo.waitingByCompany(), [{ companyId: "acme", companyName: "Acme", count: 1 }]);
    await repo.transition(a.workstream.id, "snooze", { now: "2026-12-01T10:02:00.000Z" });
    assert.deepEqual(await repo.waitingByCompany(), []);
    assert.deepEqual(await repo.wakeSnoozed("2026-12-15T00:00:00.000Z"), []);
    assert.deepEqual(await repo.wakeSnoozed("2027-01-05T00:00:00.000Z"), [a.workstream.id]);
    assert.equal((await repo.get(a.workstream.id))?.state, "awaiting_confirm");
  } finally { await mf.dispose(); }
});
