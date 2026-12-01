import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { findAssets, listingTargets, rankAssets, readGate, typeOf } from "../lib/competitive-intelligence/discovery/gated-downloads";
import { chooseDownloads, proposeGatedDownloads, type GatedDeps } from "../lib/competitive-intelligence/discovery/gated-downloads-flow";

const HOME = `<html><body><nav><a href="/customers">Customers</a><a href="/resources">Resources</a><a href="/pricing">Pricing</a><a href="/login">Log in</a></nav>
<a href="/resources/state-of-reporting-2026"><img alt="State of reporting 2026 report"><span>Download the report</span></a>
<a href="/resources/cfo-guide-automated-close">Get the e-book</a>
<a href="/resources/user-guide.pdf">Download the user guide</a></body></html>`;
const CUSTOMERS = `<ul>
<li><a href="/customers/acme-bank">Acme Bank cuts close time by 40%</a></li>
<li><a href="/customers/globex">Read the case study</a></li>
<li><a href="https://cdn.vicosight.com/files/datasheet-platform.pdf">Download PDF</a></li>
<li><a href="/customers">Customers</a></li></ul>`;
const EBOOK_PAGE = `<html><head><title>The CFO guide to automated close</title></head><body><h1>The CFO guide to automated close</h1><form><input type="email" name="work_email"></form></body></html>`;
const GATED_PAGE = `<html><head><title>State of reporting 2026 | Vicosight</title></head><body><h1>State of reporting 2026</h1><form action="/x"><input type="email" name="email"><button>Get the report</button></form></body></html>`;
const OPEN_PAGE = `<html><head><title>Acme Bank story</title></head><body><h1>Acme Bank</h1><a href="/files/acme-bank.pdf">Download PDF</a></body></html>`;

test("asset types come from the words and the address", () => {
  assert.equal(typeOf("Read the case study", "/customers/x"), "case_study");
  assert.equal(typeOf("Download the whitepaper", "/x"), "whitepaper");
  assert.equal(typeOf("Platform data sheet", "/x.pdf"), "datasheet");
  assert.equal(typeOf("Get started", "/x"), "other");
});

test("findAssets reads direct files, promised downloads and customer pages, and skips navigation and noise", () => {
  const assets = findAssets(CUSTOMERS, "https://vicosight.com/customers");
  const byUrl = Object.fromEntries(assets.map((asset) => [asset.url, asset]));
  // A datasheet is product material, not lead generation: it is not offered at all.
  assert.equal(byUrl["https://cdn.vicosight.com/files/datasheet-platform.pdf"], undefined);
  assert.equal(byUrl["https://vicosight.com/customers/acme-bank"]!.assetType, "case_study");
  assert.equal(byUrl["https://vicosight.com/customers/globex"]!.title, "Globex");
  assert.equal(assets.some((asset) => asset.url === "https://vicosight.com/customers"), false);
  const home = findAssets(HOME, "https://vicosight.com/");
  // The user guide on the same page is support material and is not offered.
  assert.deepEqual(home.map((asset) => asset.url), ["https://vicosight.com/resources/state-of-reporting-2026", "https://vicosight.com/resources/cfo-guide-automated-close"]);
});

test("listing targets come from the home page navigation first, then the usual paths, without noise", () => {
  const targets = listingTargets("https://vicosight.com/", HOME);
  assert.equal(targets[0], "https://vicosight.com/customers");
  assert.ok(targets.includes("https://vicosight.com/resources"));
  assert.equal(targets.some((url) => /login|pricing/.test(url)), false);
});

test("readGate tells a form from an open file from a page it cannot read", () => {
  assert.equal(readGate(GATED_PAGE, "https://vicosight.com/r").gate, "form");
  const open = readGate(OPEN_PAGE, "https://vicosight.com/customers/acme-bank");
  assert.equal(open.gate, "direct");
  assert.equal(open.fileUrl, "https://vicosight.com/files/acme-bank.pdf");
  assert.equal(readGate("<html><body><div id=app></div><script>render()</script></body></html>", "https://vicosight.com/x").gate, "unknown");
  assert.equal(readGate(`<div class="hbspt-form"><script>hbspt.forms.create({})</script></div>`, "https://vicosight.com/x").gate, "form");
});

test("ranking favours the missing stage, penalises repeats, and skips what is stored", () => {
  const base = { landingUrl: null, foundOn: "https://vicosight.com/", gate: "unknown" as const };
  const assets = [
    { ...base, url: "https://vicosight.com/customers/a", title: "A", assetType: "case_study" as const },
    { ...base, url: "https://vicosight.com/customers/b", title: "B", assetType: "case_study" as const },
    { ...base, url: "https://vicosight.com/customers/c", title: "C", assetType: "case_study" as const },
    { ...base, url: "https://vicosight.com/resources/wp", title: "Whitepaper", assetType: "whitepaper" as const },
    { ...base, url: "https://vicosight.com/resources/ds", title: "Datasheet", assetType: "datasheet" as const },
  ];
  const ranked = rankAssets(assets, { now: new Date("2026-12-01"), stageCounts: { validation_consensus: 9, solution_exploration: 0, supplier_selection: 0 } });
  assert.equal(ranked.length, 3);
  assert.deepEqual(new Set(ranked.map((asset) => asset.assetType)).size, 3);
  const stored = rankAssets(assets, { now: new Date("2026-12-01"), storedUrls: new Set(["https://vicosight.com/resources/wp/"]) });
  assert.equal(stored.some((asset) => asset.url.endsWith("/resources/wp")), false);
  const dated = rankAssets([{ ...base, url: "https://vicosight.com/resources/guide-2019", title: "Guide 2019", assetType: "guide" as const }, { ...base, url: "https://vicosight.com/resources/guide-2026", title: "Guide 2026", assetType: "guide" as const }], { now: new Date("2026-12-01") });
  assert.equal(dated[0]!.title, "Guide 2026");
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
  await db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json, created_at)
    VALUES ('ev1', 'vico', 1, 'u', 'u', 't', 'text/plain', 'x', 'c', 'c', 'h1', 'h2', '{}', 'x')`).run().catch(() => undefined);
  return { mf, repository: new D1DiscoveryRepository(db) };
}

/** A proposal holding one gated and one direct asset, as an older or hand-built proposal could. */
async function seeded(repository: D1DiscoveryRepository) {
  const { workstream } = await repository.ensure({ companyId: "vico", lane: "gated_downloads", origin: "on_demand", now: new Date().toISOString() });
  const candidates = [
    { url: "https://vicosight.com/resources/report", landingUrl: "https://vicosight.com/resources/report", title: "Report", assetType: "report", gate: "form", foundOn: "https://vicosight.com/", score: 50, expectedStage: "problem_identification", reasons: [] },
    { url: "https://vicosight.com/files/story.pdf", landingUrl: null, title: "Story", assetType: "case_study", gate: "direct", foundOn: "https://vicosight.com/", score: 40, expectedStage: "validation_consensus", reasons: [] },
  ];
  const parked = await repository.transition(workstream.id, "propose", { now: new Date().toISOString(), proposal: candidates });
  return { workstream: parked, candidates };
}

let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 1, 10, 0, tick++)).toISOString();
const company = { id: "vico", name: "Vicosight", websiteUrl: "https://vicosight.com/", status: "active" as const };
const pages: Record<string, string> = {
  "https://vicosight.com/": HOME,
  "https://vicosight.com/customers": CUSTOMERS,
  "https://vicosight.com/resources/state-of-reporting-2026": GATED_PAGE,
  "https://vicosight.com/customers/acme-bank": OPEN_PAGE,
  "https://vicosight.com/resources/cfo-guide-automated-close": EBOOK_PAGE,
};
const readHtml: GatedDeps["readHtml"] = async (url) => (pages[url] ? { html: pages[url]!, finalUrl: url } : null);

test("propose keeps only downloads that ask for an email, drops open files and manuals, and reports how many targets exist", async () => {
  const { mf, repository } = await open();
  try {
    let reads = 0;
    const deps: GatedDeps = { repository, company, now, readHtml: async (url) => { reads++; return readHtml(url); } };
    const result = await proposeGatedDownloads(deps, { origin: "on_demand" });
    assert.equal(result.workstream.state, "awaiting_confirm");
    assert.deepEqual(result.candidates.slice(0, 2).map((asset) => asset.gate), ["form", "form"]);
    assert.ok((result.survey?.unclear ?? 0) >= 1); // a page that could not be read is counted, ranked below confirmed targets
    assert.ok(result.candidates.some((asset) => asset.url.includes("state-of-reporting")));
    assert.ok(result.candidates.some((asset) => asset.url.includes("cfo-guide")));
    assert.equal(result.candidates.some((asset) => /user-guide|datasheet|acme-bank\.pdf/.test(asset.url)), false);
    assert.equal(result.survey?.gated, 2);
    assert.ok((result.survey?.open ?? 0) >= 1); // the story that links an open PDF is counted, not offered
    assert.equal(result.survey?.byType.report, 1);
    const spent = reads;
    const again = await proposeGatedDownloads(deps, { origin: "on_demand" });
    assert.equal(again.reused, true);
    assert.equal(again.survey?.gated, 2);
    assert.equal(reads, spent);
  } finally { await mf.dispose(); }
});

test("products you follow and earlier buying stages lift an asset above an equally typed one", () => {
  const base = { landingUrl: null, foundOn: "https://vicosight.com/", gate: "form" as const };
  const ranked = rankAssets([
    { ...base, url: "https://vicosight.com/resources/a", title: "Customer story: faster close", assetType: "case_study" },
    { ...base, url: "https://vicosight.com/resources/b", title: "Guide to Consolidation Studio", assetType: "guide" },
    { ...base, url: "https://vicosight.com/resources/c", title: "A guide to nothing in particular", assetType: "guide" },
  ], { now: new Date("2026-12-01"), productTerms: ["Consolidation Studio"] }, 3);
  assert.equal(ranked[0]!.title, "Guide to Consolidation Studio");
  assert.match(ranked[0]!.reasons.join(" "), /product you follow/);
  assert.equal(ranked[2]!.title, "Customer story: faster close");
});

test("choosing saves direct files, parks gated ones for a manual step, and finishes only when all were saved", async () => {
  const { mf, repository } = await open();
  try {
    const { workstream, candidates } = await seeded(repository);
    const direct = candidates.find((asset) => asset.gate === "direct")!;
    const gated = candidates.find((asset) => asset.gate === "form")!;
    const saved: string[] = [];
    const chooseDeps = { repository, now, saveAsset: async ({ asset }: { asset: { url: string } }) => { saved.push(asset.url); return { evidenceId: "ev1" }; } };
    const mixed = await chooseDownloads(chooseDeps, { workstreamId: workstream.id, urls: [direct.url, gated.url] });
    assert.equal(mixed.state, "awaiting_manual");
    assert.deepEqual(saved, [direct.url]);
    assert.deepEqual(mixed.expectedSenderDomains, ["vicosight.com"]);
    const chosen = mixed.chosen as Array<{ url: string; status: string }>;
    assert.equal(chosen.find((asset) => asset.url === direct.url)?.status, "saved");
    assert.equal(chosen.find((asset) => asset.url === gated.url)?.status, "needs_manual");
    assert.equal((await repository.evidenceFor(workstream.id)).length, 1);
  } finally { await mf.dispose(); }
});

test("a direct file that cannot be saved falls back to a manual step instead of failing the choice", async () => {
  const { mf, repository } = await open();
  try {
    const { workstream, candidates } = await seeded(repository);
    const direct = candidates.find((asset) => asset.gate === "direct")!;
    const result = await chooseDownloads({ repository, now, saveAsset: async () => { throw new Error("The source requires authentication or blocks access."); } }, { workstreamId: workstream.id, urls: [direct.url] });
    assert.equal(result.state, "awaiting_manual");
    assert.match((result.chosen[0] as { failure: string }).failure, /blocks access/);
    await assert.rejects(chooseDownloads({ repository, now, saveAsset: async () => ({ evidenceId: "x" }) }, { workstreamId: workstream.id, urls: [direct.url] }), /not waiting/);
  } finally { await mf.dispose(); }
});

test("all-direct choices complete the lane; an empty choice is refused", async () => {
  const { mf, repository } = await open();
  try {
    const { workstream, candidates } = await seeded(repository);
    const deps = { repository, now, saveAsset: async () => ({ evidenceId: "ev1" }) };
    await assert.rejects(chooseDownloads(deps, { workstreamId: workstream.id, urls: ["https://nowhere.example/x"] }), /at least one/);
    const direct = candidates.filter((asset) => asset.gate === "direct");
    const done = await chooseDownloads(deps, { workstreamId: workstream.id, urls: direct.map((asset) => asset.url) });
    assert.equal(done.state, "done");
  } finally { await mf.dispose(); }
});
