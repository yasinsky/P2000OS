import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { extractCaptureHandle, extractCaptureTag, formatTaggedCaptureAddress } from "../supabase/functions/_shared/capture-address";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { classifyArrival, pickConfirmationLink, pickDownloadLink, type KitLink } from "../lib/competitive-intelligence/discovery/kit";
import { matchAsset, peekKit, startKit, syncKit, type KitDeps, type KitTags } from "../lib/competitive-intelligence/discovery/kit-flow";
import type { TagArrival } from "../lib/email-intake/capture-tags";
import type { ChosenAsset } from "../lib/competitive-intelligence/discovery/gated-downloads-flow";

const TOKEN = "k3f9x2m7q1w8e5r4t6y0";

test("a tag after the plus never changes the handle, and only a well-formed token is a tag", () => {
  assert.equal(extractCaptureHandle(`dimmi.hi+${TOKEN}@inbound.pmm.zone`, "hi"), "dimmi");
  assert.equal(extractCaptureHandle("dimmi.hi@inbound.pmm.zone", "hi"), "dimmi");
  assert.equal(extractCaptureTag(`Dimmi.hi+${TOKEN.toUpperCase()}@inbound.pmm.zone`), TOKEN);
  assert.equal(extractCaptureTag("dimmi.hi@inbound.pmm.zone"), null);
  assert.equal(extractCaptureTag("dimmi.hi+short@inbound.pmm.zone"), null);
  assert.equal(extractCaptureTag("dimmi.hi+has-dash-in-it-xxxxxxxx@inbound.pmm.zone"), null);
  assert.equal(formatTaggedCaptureAddress("dimmi", "hi", "inbound.pmm.zone", TOKEN), `dimmi.hi+${TOKEN}@inbound.pmm.zone`);
});

const link = (rawUrl: string, label: string | null, category = "unclassified", resolvedUrl: string | null = null): KitLink => ({ rawUrl, label, category, resolvedUrl });

test("the download link is a direct PDF or a download-worded button, never an unsubscribe or social link", () => {
  const picked = pickDownloadLink([
    link("https://x.com/vicosight", "Follow us", "social"),
    link("https://go.vicosight.com/unsub", "Unsubscribe", "unsubscribe"),
    link("https://go.vicosight.com/e3t/abc", "Download the report", "tracking", "https://cdn.vicosight.com/state-of-reporting.pdf"),
  ]);
  assert.equal(picked?.url, "https://cdn.vicosight.com/state-of-reporting.pdf");
  assert.equal(picked?.direct, true);
  assert.equal(pickDownloadLink([link("https://vicosight.com/about", "About us")]), null);
  assert.equal(pickDownloadLink([link("https://go.vicosight.com/c/1", "Download the guide", "tracking")])?.direct, false);
});

test("a confirmation email asks for a click and carries no file; a welcome note is just kept", () => {
  const confirm = [link("https://go.vicosight.com/confirm?t=1", "Confirm your email")];
  assert.equal(classifyArrival({ subject: "Please confirm your subscription", bodyText: "", links: confirm }), "confirmation");
  assert.equal(pickConfirmationLink(confirm)?.url, "https://go.vicosight.com/confirm?t=1");
  assert.equal(classifyArrival({ subject: "Welcome", bodyText: "Thanks for joining", links: [link("https://vicosight.com", "Home")] }), "other");
  assert.equal(classifyArrival({ subject: "Your report", bodyText: "", links: [link("https://a.com/x.pdf", null)] }), "download");
});

const asset = (title: string, landing: string, status: ChosenAsset["status"] = "needs_manual"): ChosenAsset => ({ url: landing, landingUrl: landing, title, assetType: "report", gate: "form", status });

test("the file goes to the asset on the sender's site, otherwise the first one waiting", () => {
  const chosen = [asset("A", "https://alpha.com/r"), asset("B", "https://beta.com/r"), asset("C", "https://gamma.com/r", "saved")];
  assert.equal(matchAsset(chosen, { senderDomain: "beta.com", fileUrl: null }), 1);
  assert.equal(matchAsset(chosen, { senderDomain: "mailer.example", fileUrl: "https://files.alpha.com/x.pdf" }), 0);
  assert.equal(matchAsset(chosen, { senderDomain: "unknown.io", fileUrl: null }), 0);
  assert.equal(matchAsset([asset("S", "https://s.com", "saved")], { senderDomain: null, fileUrl: null }), -1);
});

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('vico', 'Vicosight', 'vico', 'competitor', 'active', 'https://vicosight.com/', '[]', '[]', 'x', 'x')`).run();
  for (const id of ["ev-email-1", "ev-email-2", "ev-email-3", "ev-file-1", "ev-file-2"]) {
    await db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json, created_at)
      VALUES (?, 'vico', 1, ?, ?, 't', 'text/plain', 'x', 'c', 'c', ?, ?, '{}', 'x')`).bind(id, `u-${id}`, `u-${id}`, `h-${id}`, `n-${id}`).run();
  }
  return { mf, repository: new D1DiscoveryRepository(db) };
}

let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 1, 12, 0, tick++)).toISOString();

async function waiting(repository: D1DiscoveryRepository, chosen: ChosenAsset[] = [asset("State of reporting", "https://vicosight.com/r/state"), asset("CFO guide", "https://vicosight.com/r/cfo")]) {
  const { workstream } = await repository.ensure({ companyId: "vico", lane: "gated_downloads", origin: "on_demand", now: now() });
  await repository.transition(workstream.id, "propose", { now: now(), proposal: chosen });
  return repository.transition(workstream.id, "confirm_manual", { now: now(), chosen, expectedSenderDomains: ["vicosight.com"] });
}

const arrival = (n: number, partial: Partial<TagArrival>): TagArrival => ({
  ingestionId: `ing-${n}`, emailId: `mail-${n}`, status: "ready", subject: "Hello", senderEmail: "marketing@vicosight.com",
  receivedAt: `2026-12-01T12:0${n}:00Z`, bodyText: "", links: [], ...partial,
});

function fakes(repository: D1DiscoveryRepository, state: { arrivals: TagArrival[]; failFetch?: boolean }) {
  const log = { revoked: [] as string[], saved: [] as string[], started: [] as string[], imported: [] as string[] };
  const tags: KitTags = {
    async start(workstreamId, domains) { log.started.push(`${workstreamId}:${domains.join(",")}`); return { tagId: "tag-1", address: `dimmi.hi+${TOKEN}@inbound.pmm.zone`, expiresAt: "2027-01-01T00:00:00Z" }; },
    async status() { return { tagId: "tag-1", address: `dimmi.hi+${TOKEN}@inbound.pmm.zone`, expiresAt: "2027-01-01T00:00:00Z", state: "active" as const }; },
    async arrivals() { return state.arrivals; },
    async revoke(workstreamId) { log.revoked.push(workstreamId); },
  };
  const deps: KitDeps = {
    repository, tags, now,
    importEmail: async ({ emailId }) => { log.imported.push(emailId); return { evidenceId: `ev-${emailId.replace("mail", "email")}` }; },
    saveFile: async ({ url }) => { if (state.failFetch) throw new Error("The source returned HTTP 404."); log.saved.push(url); return { evidenceId: `ev-file-${log.saved.length}` }; },
  };
  return { deps, log };
}

test("starting the kit needs chosen downloads, makes the tagged address, and records it on the workstream", async () => {
  const { mf, repository } = await open();
  try {
    const { workstream: early } = await repository.ensure({ companyId: "vico", lane: "gated_downloads", origin: "on_demand", now: now() });
    const { deps, log } = fakes(repository, { arrivals: [] });
    await assert.rejects(startKit(deps, early.id), /available once downloads are chosen/);
    await repository.transition(early.id, "propose", { now: now(), proposal: [] });
    await repository.transition(early.id, "confirm_manual", { now: now(), chosen: [asset("A", "https://vicosight.com/r/a")], expectedSenderDomains: ["vicosight.com"] });
    const started = await startKit(deps, early.id);
    assert.match(started.address, /^dimmi\.hi\+k3f9/);
    assert.deepEqual(log.started, [`${early.id}:vicosight.com`]);
    const saved = await repository.get(early.id);
    assert.equal(saved?.intakeTagId, "tag-1");
    assert.equal(saved?.state, "awaiting_manual");
  } finally { await mf.dispose(); }
});

test("a confirmation email is saved and surfaced for the person to click; the workstream waits for the file", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository);
    const { deps, log } = fakes(repository, { arrivals: [arrival(1, { subject: "Confirm your subscription", links: [link("https://go.vicosight.com/confirm?t=1", "Confirm your email")] })] });
    const report = await syncKit(deps, workstream.id);
    assert.equal(report.workstream.state, "awaiting_file");
    assert.equal(report.arrivals[0]!.outcome, "needs_click");
    assert.equal(report.arrivals[0]!.confirmationLink?.url, "https://go.vicosight.com/confirm?t=1");
    assert.deepEqual(log.saved, []);
    assert.equal((await repository.evidenceFor(workstream.id)).filter((row) => row.role === "email").length, 1);
  } finally { await mf.dispose(); }
});

test("download emails save the files one at a time, finish the lane when all are in, and close the address", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository);
    const state = { arrivals: [arrival(1, { subject: "Your report", links: [link("https://go.vicosight.com/e3t/1", "Download the report", "tracking", "https://cdn.vicosight.com/state.pdf")] })] };
    const { deps, log } = fakes(repository, state);
    const first = await syncKit(deps, workstream.id);
    assert.equal(first.arrivals[0]!.outcome, "saved");
    assert.equal(first.workstream.state, "awaiting_file");
    assert.equal((first.workstream.chosen as ChosenAsset[]).filter((item) => item.status === "saved").length, 1);

    state.arrivals = [arrival(2, { subject: "Your guide", links: [link("https://cdn.vicosight.com/cfo.pdf", "Download")] }), ...state.arrivals];
    const second = await syncKit(deps, workstream.id);
    assert.equal(second.workstream.state, "done");
    assert.deepEqual(log.saved, ["https://cdn.vicosight.com/state.pdf", "https://cdn.vicosight.com/cfo.pdf"]);
    assert.deepEqual(log.revoked, [workstream.id]);
    const evidence = await repository.evidenceFor(workstream.id);
    assert.equal(evidence.filter((row) => row.role === "file").length, 2);
  } finally { await mf.dispose(); }
});

test("syncing again handles nothing twice; a file that cannot be fetched is retried, not lost", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository, [asset("Only", "https://vicosight.com/r/only")]);
    const state = { arrivals: [arrival(1, { links: [link("https://cdn.vicosight.com/only.pdf", "Download PDF")] })], failFetch: true };
    const { deps, log } = fakes(repository, state);
    const failed = await syncKit(deps, workstream.id);
    assert.equal(failed.arrivals[0]!.outcome, "file_failed");
    assert.match(failed.arrivals[0]!.failure ?? "", /HTTP 404/);
    assert.equal(failed.workstream.state, "awaiting_file");
    state.failFetch = false;
    const retried = await syncKit(deps, workstream.id);
    assert.equal(retried.workstream.state, "done");
    assert.deepEqual(log.saved, ["https://cdn.vicosight.com/only.pdf"]);
    const again = await syncKit(deps, workstream.id);
    assert.equal(again.workstream.state, "done");
    assert.equal(log.saved.length, 1);
  } finally { await mf.dispose(); }
});

test("peek changes nothing: unhandled mail shows as new, mail still being read as reading", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository);
    const { deps, log } = fakes(repository, { arrivals: [arrival(1, {}), arrival(2, { status: "processing", emailId: null })] });
    const report = await peekKit(deps, workstream.id);
    assert.deepEqual(report.arrivals.map((item) => item.outcome), ["new", "reading"]);
    assert.equal(report.workstream.state, "awaiting_manual");
    assert.deepEqual(log.imported, []);
  } finally { await mf.dispose(); }
});
