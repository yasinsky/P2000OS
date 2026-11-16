import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import {
  CI_COMPETITOR_DISCOVERY_MAX_QUERIES,
  CI_COMPETITOR_SUGGESTION_CAP,
  discoverCompetitors,
  domainMatchesName,
  extractCompetitorNames,
  mergeCandidateSightings,
  ownSiteComparisonLinks,
  resolveSightingDomains,
  sightingsFromSearchItems,
  type CiCompetitorCandidateDraft,
  type CiCompetitorDiscoveryDependencies,
} from "../lib/competitive-intelligence/competitor-discovery";
import { createTavilyDiscoverySearch } from "../lib/competitive-intelligence/competitor-discovery-providers";
import { projectCoverageCell, type CoverageManifestRow } from "../lib/competitive-intelligence/coverage";
import { OnboardingService } from "../lib/competitive-intelligence/onboarding";
import { D1OnboardingRepository } from "../lib/competitive-intelligence/onboarding-repository";
import { extractSiteIdentity, nameFromTitle, resolveOwnCompany, type OwnCompanyDependencies } from "../lib/competitive-intelligence/own-company";
import type { CiRecognitionResult } from "../lib/competitive-intelligence/recognition";
import type { UsageEventPayload } from "../lib/usage-schema";

const now = new Date("2026-10-19T09:00:00.000Z");
const same = (actual: unknown, expected: unknown, message?: string) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message ?? "values must match");

const ACME_HTML = `<!doctype html><html><head>
  <title>Acme | The analytics platform for finance teams</title>
  <meta property="og:site_name" content="Acme Analytics">
  <meta name="description" content="Close the books faster.">
  <link rel="icon" href="/favicon.png">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme Analytics Ltd"}</script>
</head><body><a href="/compare/acme-vs-ledgerly">Compare</a><a href="/pricing">Pricing</a></body></html>`;

const noRecognition = async (): Promise<CiRecognitionResult> => ({ state: "no_match", candidates: [], message: "not configured" });

// --- Real D1 ---------------------------------------------------------------

async function openWorkspace() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    // 0019 seeds personas in one oversized statement; the CI schema does not depend on it.
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
    "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
  );
  const repository = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database);
  const store = new D1OnboardingRepository(db as unknown as D1Database);
  let counter = 0;
  const id = () => `id-${++counter}`;
  const Service = loadCiService();
  const ciService = new Service({ repository, now: () => now, id });
  return { mf, db, repository, store, ciService, id };
}

function onboarding(
  workspace: Awaited<ReturnType<typeof openWorkspace>>,
  overrides: { ownCompany?: Partial<OwnCompanyDependencies>; discovery?: CiCompetitorDiscoveryDependencies } = {},
) {
  return new OnboardingService({
    repository: workspace.repository as never,
    service: workspace.ciService as never,
    store: workspace.store,
    ownCompany: {
      fetchHomepage: async (url) => ({ finalUrl: url, html: ACME_HTML }),
      recognize: noRecognition,
      ...overrides.ownCompany,
    },
    discovery: () => overrides.discovery ?? { search: null, recognize: null, fetchPage: null },
    now: () => now,
    id: workspace.id,
  });
}

async function countCompanies(db: D1Database) {
  return Number((await db.prepare("SELECT COUNT(*) AS n FROM ci_companies").first<{ n: number }>())?.n ?? 0);
}

async function seedCompany(db: D1Database, input: { id: string; name: string; website: string; self?: boolean; status?: string; scanState?: string }) {
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json, status, is_self, recognition_state, scan_state, created_at, updated_at)
    VALUES (?, ?, ?, 'competitor', ?, '[]', '[]', ?, ?, 'confirmed', ?, '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`)
    .bind(input.id, input.name, input.id, input.website, input.status ?? "active", input.self ? 1 : 0, input.scanState ?? "unscanned").run();
}

async function seedScan(db: D1Database, input: { id: string; companyId: string; status: string; reviewOutcome?: string | null; manifest?: Array<Partial<CoverageManifestRow> & { requestedUrl: string }> }) {
  await db.prepare(`INSERT INTO ci_company_profile_scan_runs (id, company_id, trigger, status, company_updated_at, instruction_version, schema_version, scan_version, review_outcome, started_at)
    VALUES (?, ?, 'initial', ?, '2026-10-01T00:00:00.000Z', '1', '1', '1', ?, '2026-10-02T00:00:00.000Z')`)
    .bind(input.id, input.companyId, input.status, input.reviewOutcome ?? null).run();
  for (const [index, row] of (input.manifest ?? []).entries()) {
    await db.prepare(`INSERT INTO ci_scan_manifest (id, scan_id, requested_url, final_url, aliases_json, source_class, access_mode, decision, score_json, collection_status, safe_error_code, created_at)
      VALUES (?, ?, ?, ?, '[]', ?, ?, ?, '{}', ?, ?, ?)`)
      .bind(`${input.id}-m${index}`, input.id, row.requestedUrl, row.finalUrl ?? row.requestedUrl, row.sourceClass ?? "corporate_website", row.accessMode ?? "collectable",
        row.decision ?? "collect_once", row.collectionStatus ?? "captured", row.safeErrorCode ?? null, `2026-10-02T00:00:0${index}.000Z`).run();
  }
}

// --- Identity: never auto-saved --------------------------------------------

test("site identity prefers og:site_name, then schema.org, then the brand segment of the title", () => {
  const identity = extractSiteIdentity(ACME_HTML);
  assert.equal(identity.siteName, "Acme Analytics");
  assert.equal(identity.schemaName, "Acme Analytics Ltd");
  assert.equal(identity.description, "Close the books faster.");
  assert.equal(nameFromTitle("Home - Ledgerly"), "Ledgerly");
  assert.equal(nameFromTitle("Ledgerly | Spend management for modern finance teams"), "Ledgerly");
  assert.equal(nameFromTitle("Welcome to Northwind"), "Northwind");
  assert.equal(nameFromTitle(null), null);
});

test("resolving the own company proposes an identity and never saves it", async () => {
  const workspace = await openWorkspace();
  try {
    const service = onboarding(workspace);
    const byUrl = await service.resolveOwnCompany({ websiteUrl: "acme.example" });
    assert.equal(byUrl.state, "proposed");
    assert.equal(byUrl.saved, false);
    assert.equal(byUrl.proposals[0].name, "Acme Analytics");
    assert.equal(byUrl.proposals[0].nameSource, "og:site_name");
    assert.equal(byUrl.proposals[0].websiteUrl, "https://acme.example/");
    assert.equal(byUrl.proposals[0].logoUrl, "https://acme.example/favicon.png");
    assert.ok(byUrl.proposals[0].alternativeNames.includes("Acme Analytics Ltd"));

    const byName = await onboarding(workspace, {
      ownCompany: {
        recognize: async () => ({
          state: "ambiguous",
          message: "More than one",
          candidates: ["acme.example", "acme.example.net"].map((domain, index) => ({
            id: domain, name: "Acme", officialWebsite: `https://${domain}/`, domain, logoUrl: null, description: null,
            location: null, organisationType: "Company", relationships: [], updateSources: [], confidence: 80 - index, sourceUrls: [],
          })),
        }),
      },
    }).resolveOwnCompany({ name: "Acme" });
    assert.equal(byName.state, "ambiguous");
    assert.equal(byName.proposals.length, 2);

    const unreachable = await onboarding(workspace, { ownCompany: { fetchHomepage: async () => { throw new Error("robots"); } } })
      .resolveOwnCompany({ websiteUrl: "https://acme.example" });
    assert.equal(unreachable.state, "unreachable");
    const noProvider = await onboarding(workspace).resolveOwnCompany({ name: "Acme" });
    assert.equal(noProvider.state, "no_match");
    await assert.rejects(() => resolveOwnCompany({}, { fetchHomepage: async () => ({ finalUrl: "", html: "" }), recognize: noRecognition }), /name or its website/);

    assert.equal(await countCompanies(workspace.db as unknown as D1Database), 0, "resolution must not write a company");
    assert.equal((await service.status()).checks[0].met, false);

    // Confirm goes through the normal create path with isSelf.
    const confirmed = await workspace.ciService.createCompany({
      name: byUrl.proposals[0].name, websiteUrl: byUrl.proposals[0].websiteUrl, recognitionState: "confirmed", isSelf: true,
    });
    assert.equal(confirmed.isSelf, true);
    const status = await service.status();
    assert.equal(status.checks[0].met, true);
    assert.equal(status.selfCompanyName, "Acme Analytics");

    // Re-resolving on a populated workspace reports the existing company instead of duplicating it.
    const again = await service.resolveOwnCompany({ websiteUrl: "https://acme.example" });
    assert.equal(again.existingSelf?.name, "Acme Analytics");
    assert.equal(again.existingMatches[0]?.companyId, confirmed.id);
    assert.equal(await countCompanies(workspace.db as unknown as D1Database), 1);
  } finally {
    await workspace.mf.dispose();
  }
});

// --- Discovery: extraction, dedup by domain, corroboration -------------------

test("names come from deterministic comparison patterns and exclude the own company", () => {
  same(extractCompetitorNames("ClickUp vs Asana vs Trello | Compare project tools", "Asana"), ["ClickUp", "Trello"]);
  same(extractCompetitorNames("The best alternatives to Asana include ClickUp, Wrike, Smartsheet and Notion.", "Asana"), ["ClickUp", "Wrike", "Smartsheet", "Notion"]);
  same(extractCompetitorNames("Asana alternatives: Wrike, monday.com, Teamwork", "Asana"), ["Wrike", "monday.com", "Teamwork"]);
  same(extractCompetitorNames("Compare Asana and Basecamp side by side", "Asana"), ["Basecamp"]);
  same(extractCompetitorNames("Top 10 Asana Alternatives & Competitors in 2026 - G2", "Asana"), []);
  assert.ok(domainMatchesName("clickup.com", "ClickUp"));
  assert.ok(domainMatchesName("monday.com", "monday.com"));
  assert.ok(!domainMatchesName("g2.com", "ClickUp"));
});

test("candidates are deduplicated by normalized domain and corroboration counts distinct methods", () => {
  const sightings = [
    ...sightingsFromSearchItems({
      method: "comparison_search", query: "\"Acme\" vs", ownName: "Acme", ownDomain: "acme.example",
      items: [
        { title: "Ledgerly vs Acme: honest comparison", url: "https://www.ledgerly.io/compare/acme", content: "" },
        { title: "Ledgerly vs Acme (2026)", url: "https://ledgerly.io/blog/ledgerly-vs-acme", content: "" },
        { title: "Acme vs Northwind", url: "https://acme.example/vs/northwind", content: "Compare Acme and Northwind" },
      ],
    }),
    ...sightingsFromSearchItems({
      method: "comparison_search", query: "\"Acme\" alternatives", ownName: "Acme", ownDomain: "acme.example",
      items: [{ title: "Acme alternatives", url: "https://www.g2.com/products/acme/competitors/alternatives", content: "Alternatives to Acme include Ledgerly, Northwind and Contoso." }],
    }),
  ];
  // The G2 page is a review site whatever query found it.
  assert.ok(sightings.some((sighting) => sighting.method === "review_site"));
  const resolved = resolveSightingDomains(sightings, ["https://northwind.app/pricing", "https://www.g2.com/x", "https://acme.example/"], "acme.example");
  const { candidates, unresolved } = mergeCandidateSightings(resolved, "acme.example");
  same(candidates.map((candidate) => [candidate.normalizedDomain, candidate.methods, candidate.occurrenceCount]), [
    ["ledgerly.io", ["comparison_search", "review_site"], 3],
    ["northwind.app", ["comparison_search", "review_site"], 2],
  ]);
  const ledgerly = candidates[0];
  assert.equal(ledgerly.name, "Ledgerly");
  assert.equal(new URL(ledgerly.websiteUrl).hostname.replace(/^www\./, ""), "ledgerly.io");
  assert.ok(ledgerly.citations.every((citation) => citation.url && citation.method));
  same(unresolved.map((item) => item.name), ["Contoso"], "names without a confirmed website are reported, never stored with a guessed domain");
  assert.ok(!candidates.some((candidate) => candidate.normalizedDomain === "acme.example" || candidate.normalizedDomain === "g2.com"));
  same(ownSiteComparisonLinks(ACME_HTML, "https://acme.example/"), ["https://acme.example/compare/acme-vs-ledgerly"]);
});

test("storing candidates twice merges by domain, keeps decisions and respects the cap", async () => {
  const workspace = await openWorkspace();
  try {
    const draft = (domain: string, methods: CiCompetitorCandidateDraft["methods"], occurrenceCount = 1): CiCompetitorCandidateDraft => ({
      name: domain.split(".")[0], normalizedDomain: domain, websiteUrl: `https://${domain}/`, methods, occurrenceCount,
      citations: [{ url: `https://${domain}/vs`, title: domain, method: methods[0] }],
    });
    const context = { operationId: null, now: now.toISOString(), id: workspace.id, cap: 2, companyByDomain: new Map([["tracked.io", "tracked-company"]]) };
    await seedCompany(workspace.db as unknown as D1Database, { id: "tracked-company", name: "Tracked", website: "https://tracked.io/" });
    const first = await workspace.store.upsertCompetitorCandidates([draft("a.io", ["comparison_search"]), draft("b.io", ["review_site"]), draft("c.io", ["review_site"]), draft("tracked.io", ["review_site"])], context);
    same(first, { inserted: 3, merged: 0, linkedToCompany: 1, skippedOverCap: 1 });
    await workspace.store.decideCompetitorCandidate((await workspace.store.listCompetitorCandidates()).find((c) => c.normalizedDomain === "b.io")!.id, { state: "ignored", now: now.toISOString() });
    const second = await workspace.store.upsertCompetitorCandidates([draft("a.io", ["review_site"], 4), draft("b.io", ["comparison_search"])], context);
    same(second, { inserted: 0, merged: 2, linkedToCompany: 0, skippedOverCap: 0 });
    const all = await workspace.store.listCompetitorCandidates();
    same(all.map((candidate) => [candidate.normalizedDomain, candidate.state, candidate.methods, candidate.occurrenceCount]), [
      ["a.io", "suggested", ["comparison_search", "review_site"], 4],
      ["b.io", "ignored", ["comparison_search", "review_site"], 1],
      ["tracked.io", "added", ["review_site"], 1],
    ]);
    assert.equal(all.find((candidate) => candidate.normalizedDomain === "tracked.io")?.companyId, "tracked-company");
    assert.equal(CI_COMPETITOR_SUGGESTION_CAP, 30);
  } finally {
    await workspace.mf.dispose();
  }
});

// --- Provider-absent degradation -------------------------------------------

test("without a search provider discovery suggests nothing and records an unresolved operation", async () => {
  const workspace = await openWorkspace();
  try {
    const db = workspace.db as unknown as D1Database;
    await assert.rejects(() => onboarding(workspace).discover(), (error: { code?: string }) => error.code === "OWN_COMPANY_REQUIRED");
    await seedCompany(db, { id: "acme", name: "Acme", website: "https://acme.example/", self: true });
    const plainHome = "<html><title>Acme</title><a href='/pricing'>Pricing</a></html>";
    const result = await onboarding(workspace, {
      discovery: { search: null, recognize: null, fetchPage: async (url) => ({ finalUrl: url, html: plainHome }) },
    }).discover();
    assert.equal(result.state, "unresolved");
    assert.equal(result.providerConfigured, false);
    assert.equal(result.queryCount, 0);
    same(result.suggestions, []);
    assert.match(result.message, /Add competitors manually/);
    const operation = await db.prepare("SELECT operation_type AS type, state, safe_error_code AS code FROM ci_operations WHERE id = ?").bind(result.operationId).first();
    same(operation, { type: "competitor_discovery", state: "unresolved", code: "SEARCH_PROVIDER_NOT_CONFIGURED" });
    assert.equal(Number((await db.prepare("SELECT COUNT(*) AS n FROM ci_competitor_candidates").first<{ n: number }>())?.n), 0);

    // The own site's comparison page is real evidence, so it still names competitors.
    const withCompare = await onboarding(workspace, {
      discovery: {
        search: null,
        recognize: null,
        fetchPage: async (url) => url.endsWith("/compare/acme-vs-ledgerly")
          ? { finalUrl: url, html: "<title>Acme vs Ledgerly</title><h1>Acme vs Ledgerly</h1><a href='https://ledgerly.io/'>Ledgerly</a>" }
          : { finalUrl: url, html: ACME_HTML },
      },
    }).discover();
    same(withCompare.suggestions.map((candidate) => [candidate.normalizedDomain, candidate.methods]), [["ledgerly.io", ["own_site"]]]);
    assert.match(withCompare.message, /No search provider is configured/);
  } finally {
    await workspace.mf.dispose();
  }
});

// --- Portfolio cap ---------------------------------------------------------

test("Add respects the active competitor cap and leaves the candidate suggested", async () => {
  const workspace = await openWorkspace();
  try {
    const db = workspace.db as unknown as D1Database;
    for (let index = 0; index < 10; index += 1) await seedCompany(db, { id: `c${index}`, name: `Company ${index}`, website: `https://c${index}.example/` });
    await workspace.store.upsertCompetitorCandidates([{
      name: "Ledgerly", normalizedDomain: "ledgerly.io", websiteUrl: "https://ledgerly.io/", methods: ["review_site"], occurrenceCount: 2,
      citations: [{ url: "https://www.g2.com/x", title: "x", method: "review_site" }],
    }], { operationId: null, now: now.toISOString(), id: workspace.id, cap: 15, companyByDomain: new Map() });
    const candidate = (await workspace.store.listCompetitorCandidates())[0];
    const service = onboarding(workspace);
    await assert.rejects(() => service.addCandidate(candidate.id, { scan: false }), (error: { code?: string; message: string }) =>
      error.code === "ACTIVE_COMPANY_LIMIT" && /up to 10 active competitors/.test(error.message));
    assert.equal((await workspace.store.getCompetitorCandidate(candidate.id))?.state, "suggested");

    await db.prepare("UPDATE ci_companies SET status = 'archived' WHERE id = 'c9'").run();
    const added = await service.addCandidate(candidate.id, { scan: false });
    assert.equal(added.candidate?.state, "added");
    assert.ok(added.companyId);
    const again = await service.addCandidate(candidate.id, { scan: false });
    assert.equal(again.alreadyAdded, true, "adding twice is a no-op");
    assert.equal(Number((await db.prepare("SELECT COUNT(*) AS n FROM ci_companies WHERE name = 'Ledgerly'").first<{ n: number }>())?.n), 1);
    const feedback = await workspace.repository.listFeedback("competitor_candidate", candidate.id);
    assert.equal(feedback[0].decision, "accept");

    await workspace.store.upsertCompetitorCandidates([{
      name: "Northwind", normalizedDomain: "northwind.app", websiteUrl: "https://northwind.app/", methods: ["comparison_search"], occurrenceCount: 1,
      citations: [{ url: "https://northwind.app/vs", title: "x", method: "comparison_search" }],
    }], { operationId: null, now: now.toISOString(), id: workspace.id, cap: 15, companyByDomain: new Map() });
    const northwind = (await workspace.store.listCompetitorCandidates({ states: ["suggested"] }))[0];
    const ignored = await service.ignoreCandidate(northwind.id, { reason: "Different market" });
    assert.equal(ignored.candidate?.state, "ignored");
    const ignoreFeedback = await workspace.repository.listFeedback("competitor_candidate", northwind.id);
    assert.equal(ignoreFeedback[0].decision, "ignore");
    assert.equal(ignoreFeedback[0].reason, "Different market");
  } finally {
    await workspace.mf.dispose();
  }
});

// --- Coverage and decisions -------------------------------------------------

test("coverage projects manifest states and a Monitor decision creates the source", async () => {
  const cell = (rows: Array<Partial<CoverageManifestRow>>) => projectCoverageCell("newsroom", rows.map((row) => ({
    companyId: "x", requestedUrl: "https://x.example/news", finalUrl: null, sourceClass: "newsroom", accessMode: "collectable",
    decision: "collect_once", collectionStatus: "captured", safeErrorCode: null, ...row,
  })), []);
  assert.equal(cell([{}]).state, "found");
  assert.equal(cell([{ accessMode: "adapter_required", collectionStatus: "skipped" }]).state, "needs_adapter");
  assert.equal(cell([{ collectionStatus: "failed", safeErrorCode: "ROBOTS_BLOCKED" }]).state, "blocked");
  assert.equal(projectCoverageCell("newsroom", [], []).state, "not_found");
  assert.equal(cell([{ accessMode: "indexed_only", collectionStatus: "indexed_only" }]).state, "found", "a search-discovered citation is a found class");
  assert.equal(cell([{ accessMode: "indexed_only", collectionStatus: "indexed_only", safeErrorCode: "SOURCE_FETCH_FAILED" }]).state, "blocked", "a citation whose fetch failed is not usable");

  const workspace = await openWorkspace();
  try {
    const db = workspace.db as unknown as D1Database;
    await seedCompany(db, { id: "acme", name: "Acme", website: "https://acme.example/", self: true, scanState: "active" });
    await seedScan(db, {
      id: "scan-1", companyId: "acme", status: "pending_review", manifest: [
        { requestedUrl: "https://acme.example/", sourceClass: "corporate_website" },
        { requestedUrl: "https://acme.example/newsroom", sourceClass: "newsroom" },
        { requestedUrl: "https://www.linkedin.com/company/acme", sourceClass: "linkedin", accessMode: "manual_required", decision: "needs_manual_access", collectionStatus: "skipped" },
      ],
    });
    const service = onboarding(workspace);
    const coverage = (await service.coverage()).find((item) => item.companyId === "acme")!;
    same(coverage.cells.filter((item) => item.state !== "not_found").map((item) => [item.sourceClass, item.state, item.decision, item.decided]), [
      ["corporate_website", "found", "collect_once", false],
      ["newsroom", "found", "collect_once", false],
      ["linkedin", "needs_adapter", "needs_manual_access", false],
    ]);
    assert.equal((await service.status()).checks[1].met, false);
    const decided = await service.decideSourceClass("acme", { sourceClass: "newsroom", decision: "monitor" });
    assert.equal(decided.createdSource, true);
    assert.equal(decided.manifestRows, 1);
    const after = (await service.coverage()).find((item) => item.companyId === "acme")!.cells.find((item) => item.sourceClass === "newsroom")!;
    same([after.decision, after.decided, after.sourceIds.length], ["monitor", true, 1]);
    assert.equal((await service.status()).checks[1].met, true, "one monitored class meets the sources check");
    const manifest = await db.prepare("SELECT decision FROM ci_scan_manifest WHERE source_class = 'newsroom'").first<{ decision: string }>();
    assert.equal(manifest?.decision, "monitor");
    assert.equal((await workspace.repository.listFeedback("source_class", "acme:newsroom"))[0].decision, "accept");

    await service.decideSourceClass("acme", { sourceClass: "newsroom", decision: "ignore" });
    const source = (await workspace.repository.listSources("acme"))[0];
    assert.equal(source.sourceType, "newsroom", "the created source keeps the class it was chosen for");
    assert.equal(source.monitoringState, "ignore", "a later decision goes through the source register");
    await assert.rejects(() => service.decideSourceClass("acme", { sourceClass: "release_notes", decision: "monitor" }), (error: { code?: string }) => error.code === "SOURCE_CLASS_NOT_FOUND");
    await assert.rejects(() => service.decideSourceClass("acme", { sourceClass: "release_notes", decision: "ignore", url: "https://acme.example/releases" }), (error: { code?: string }) => error.code === "INVALID_SOURCE_DECISION");
    const manual = await service.decideSourceClass("acme", { sourceClass: "release_notes", decision: "monitor", url: "https://acme.example/releases" });
    assert.equal(manual.createdSource, true, "a person-supplied URL can start monitoring a class the scan did not find");
    assert.equal((await workspace.repository.listSources("acme")).some((item) => item.sourceType === "release_notes"), true);
    await assert.rejects(() => service.decideSourceClass("acme", { sourceClass: "newsroom", decision: "maybe" }), (error: { code?: string }) => error.code === "INVALID_SOURCE_DECISION");
  } finally {
    await workspace.mf.dispose();
  }
});

// --- Idempotent resume ------------------------------------------------------

test("a populated workspace resumes at the first unmet check and re-running duplicates nothing", async () => {
  const workspace = await openWorkspace();
  try {
    const db = workspace.db as unknown as D1Database;
    await seedCompany(db, { id: "acme", name: "Acme", website: "https://acme.example/", self: true, scanState: "active" });
    await seedCompany(db, { id: "ledgerly", name: "Ledgerly", website: "https://ledgerly.io/", scanState: "active" });
    await seedCompany(db, { id: "northwind", name: "Northwind", website: "https://northwind.app/", scanState: "active" });
    await db.prepare(`INSERT INTO ci_sources (id, company_id, source_type, label, url, canonical_url, monitoring_state, created_at, updated_at)
      VALUES ('s1', 'acme', 'website', 'Newsroom', 'https://acme.example/news', 'https://acme.example/news', 'monitor', 't', 't')`).run();
    await seedScan(db, { id: "scan-a", companyId: "ledgerly", status: "completed", reviewOutcome: "accepted" });
    const service = onboarding(workspace);
    const status = await service.status();
    same(status.checks.map((check) => check.met), [true, true, true, true, false]);
    assert.equal(status.resumeStep, 5);
    // Migration 0030 ships the events table: the timeline check is a real, unmet check until an event is accepted.
    assert.equal(status.checks[4].pending, undefined, "with the events table the timeline check is no longer pending");
    assert.match(status.checks[4].detail, /No accepted events yet/);
    assert.equal(status.timelineAvailable, true);
    await service.status();
    assert.equal(Number((await db.prepare("SELECT COUNT(*) AS n FROM ci_onboarding_state").first<{ n: number }>())?.n), 1);
    assert.equal((await workspace.store.getOnboardingState())?.completedAt, now.toISOString(), "the four required checks complete setup; the Timeline check is optional");

    // Discovery on a workspace that already tracks the companies it finds: linked, not suggested twice.
    const search: CiCompetitorDiscoveryDependencies["search"] = {
      id: "fixture",
      run: async (queries) => ({
        batches: [{ query: queries[0], items: [{ title: "Ledgerly vs Acme", url: "https://ledgerly.io/vs/acme", content: "" }, { title: "Contoso vs Acme", url: "https://contoso.com/acme", content: "" }] }],
        queriesRun: 1,
      }),
    };
    const discovery = { search, recognize: null, fetchPage: null };
    const first = await onboarding(workspace, { discovery }).discover();
    const second = await onboarding(workspace, { discovery }).discover();
    same(first.suggestions.map((candidate) => candidate.normalizedDomain), ["contoso.com"]);
    same(second.suggestions.map((candidate) => candidate.normalizedDomain), ["contoso.com"]);
    same(second.stored, { inserted: 0, merged: 2, linkedToCompany: 0, skippedOverCap: 0 });
    const rows = await db.prepare("SELECT normalized_domain AS domain, state, company_id AS companyId FROM ci_competitor_candidates ORDER BY normalized_domain").all();
    same(rows.results, [{ domain: "contoso.com", state: "suggested", companyId: null }, { domain: "ledgerly.io", state: "added", companyId: "ledgerly" }]);

    // The Timeline check is optional: the four required checks complete setup without any accepted event.
    const withoutEvent = await service.status();
    assert.equal(withoutEvent.allMet, true);
    assert.equal(withoutEvent.checks.find((check) => check.id === "contextualize")?.met, false);
    assert.equal(withoutEvent.completedAt, now.toISOString());
    // An accepted event (migration 0030) meets the optional check; completion stays remembered.
    await db.prepare(`INSERT INTO ci_events (id, company_id, event_date, event_type, description, state, origin, manual_note, created_at)
      VALUES ('e1', 'ledgerly', '2026-09-01', 'release', 'Shipped v2', 'accepted', 'manual', 'Changelog', 't')`).run();
    const complete = await service.status();
    assert.equal(complete.allMet, true);
    assert.equal(complete.completedAt, now.toISOString());
    await db.prepare("UPDATE ci_companies SET status = 'archived' WHERE id = 'northwind'").run();
    const later = await service.status();
    assert.equal(later.allMet, false);
    assert.equal(later.completedAt, now.toISOString(), "completion is remembered; the checklist card stays hidden");
  } finally {
    await workspace.mf.dispose();
  }
});

// --- Bounded and logged ----------------------------------------------------

test("discovery spends at most 8 queries and logs them to Cost Lab telemetry", async () => {
  const previous = process.env.TAVILY_API_KEY;
  try {
    const tavilyQueries: Array<{ query: string; include_domains?: string[] }> = [];
    const usage: UsageEventPayload[] = [];
    const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { query: string; include_domains?: string[] };
      tavilyQueries.push(body);
      return Response.json({
        request_id: `r${tavilyQueries.length}`,
        usage: { credits: 1 },
        results: [
          { title: "Ledgerly vs Acme", url: "https://ledgerly.io/compare/acme", content: "Alternatives to Acme include Ledgerly, Contoso and Fabrikam." },
          { title: "Acme alternatives", url: "https://www.capterra.com/p/1/acme/alternatives", content: "Acme alternatives: Contoso, Fabrikam" },
        ],
      });
    }) as typeof fetch;
    const search = createTavilyDiscoverySearch({
      apiKey: "fixture", operationId: "op-1", fetcher, now: () => now,
      telemetry: { async reportUsageEvent(payload) { usage.push(payload); return { ok: true }; } },
    });
    let recognitions = 0;
    const run = await discoverCompetitors({ name: "Acme", websiteUrl: "https://acme.example/" }, {
      search,
      recognize: async (name) => {
        recognitions += 1;
        const domain = `${name.toLowerCase()}.com`;
        return { state: "matched", message: "", candidates: [{
          id: domain, name, officialWebsite: `https://${domain}/`, domain, logoUrl: null, description: null, location: null,
          organisationType: "Company", relationships: [], updateSources: [], confidence: 90, sourceUrls: [],
        }] };
      },
      fetchPage: null,
      maxQueries: 50,
    });
    assert.ok(tavilyQueries.length + recognitions <= CI_COMPETITOR_DISCOVERY_MAX_QUERIES, "searches plus website lookups stay within the bound");
    assert.equal(run.queryCount, tavilyQueries.length + recognitions);
    assert.equal(tavilyQueries.length, 6);
    assert.equal(recognitions, 2, "the remaining budget resolves the two most-seen names");
    same(tavilyQueries.filter((query) => query.include_domains).map((query) => query.include_domains), [["g2.com"], ["capterra.com", "sourceforge.net"], ["trustpilot.com"]]);
    same(run.candidates.map((candidate) => candidate.normalizedDomain).sort(), ["contoso.com", "fabrikam.com", "ledgerly.io"]);
    const ledgerly = run.candidates.find((candidate) => candidate.normalizedDomain === "ledgerly.io")!;
    same(ledgerly.methods, ["comparison_search", "review_site"]);
    assert.equal(usage.length, 1);
    assert.equal(usage[0].workflow, "competitor-discovery");
    assert.equal(usage[0].usage.search_count, 6);
    assert.equal(usage[0].metadata?.query_count, 6);
    assert.equal(usage[0].metadata?.operation_id, "op-1");

    // A tight budget is honoured too.
    tavilyQueries.length = 0;
    const tight = await discoverCompetitors({ name: "Acme", websiteUrl: "https://acme.example/" }, { search, recognize: null, fetchPage: null, maxQueries: 2 });
    assert.equal(tavilyQueries.length, 2);
    assert.equal(tight.queryCount, 2);
  } finally {
    if (previous == null) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = previous;
  }
});

// --- Step 1 lookup: homepage first, own domain only ---------------------------

test("a name lookup offers the company's homepage, never a subdomain or a page that only mentions the name", async () => {
  const { candidatesFromSearchResults, nameDomainMatch } = await import("../lib/competitive-intelligence/recognition");
  const candidates = candidatesFromSearchResults({
    name: "Oneflow",
    category: "competitor",
    checkedAt: now.toISOString(),
    results: [
      { title: "Careers at Oneflow", url: "https://careers.oneflow.com/", content: "Join Oneflow. Open positions." },
      { title: "Oneflow case study", url: "https://www.tavily.com/blog/oneflow-case-study", content: "How Oneflow uses search. Oneflow is a contract platform." },
      { title: "Oneflow blog", url: "https://oneflow.com/blog", content: "News from Oneflow." },
      { title: "Oneflow | LinkedIn", url: "https://www.linkedin.com/company/oneflow", content: "Oneflow" },
    ],
  });
  same(candidates.map((candidate) => [candidate.domain, candidate.officialWebsite]), [["oneflow.com", "https://oneflow.com/"]]);
  same(candidates[0].sourceUrls, ["https://careers.oneflow.com/", "https://oneflow.com/blog"]);
  assert.ok(candidates[0].confidence >= 84);

  // Without a domain that carries the name, mentions stay visible but score low.
  const mentions = candidatesFromSearchResults({
    name: "Oneflow", category: "competitor", checkedAt: now.toISOString(),
    results: [{ title: "Oneflow case study", url: "https://www.tavily.com/blog/oneflow-case-study", content: "Oneflow" }],
  });
  assert.equal(mentions[0].domain, "tavily.com");
  assert.ok(mentions[0].confidence < 60);

  assert.equal(nameDomainMatch("Acme Analytics", "acme.com"), "exact");
  assert.equal(nameDomainMatch("Acme", "getacme.io"), "partial");
  assert.equal(nameDomainMatch("Acme", "acme.github.io"), "exact");
  assert.equal(nameDomainMatch("Oneflow", "tavily.com"), "none");
});

test("a homepage that refuses the server fetch still yields the homepage, not a careers subdomain", async () => {
  const { recognizeOrganisation } = await import("../lib/competitive-intelligence/recognition");
  const previous = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "fixture-key";
  try {
    const fetched: string[] = [];
    const result = await recognizeOrganisation({ name: "Oneflow", category: "competitor" }, {
      fetcher: async (input) => {
        const url = String(input);
        if (url.includes("api.tavily.com")) {
          return Response.json({ results: [{ title: "Careers at Oneflow", url: "https://career.oneflow.com/", content: "Join our mission to reinvent contracts." }] });
        }
        fetched.push(url);
        if (url.startsWith("https://career.oneflow.com")) {
          return new Response('<html><head><link rel="icon" href="/mark.png"></head></html>', { headers: { "content-type": "text/html" } });
        }
        return new Response("forbidden", { status: 403, headers: { "content-type": "text/html" } });
      },
    });
    same(result.candidates.map((candidate) => [candidate.domain, candidate.officialWebsite]), [["oneflow.com", "https://oneflow.com/"]]);
    assert.equal(result.candidates[0].logoUrl, "https://career.oneflow.com/mark.png");
    same(fetched, ["https://oneflow.com/", "https://www.oneflow.com/", "https://career.oneflow.com/"]);
  } finally {
    if (previous == null) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = previous;
  }
});

test("a clear name match is proposed outright and hands its own-domain pages to the source scan", async () => {
  const candidate = (domain: string, confidence: number, sourceUrls: string[]) => ({
    id: domain, name: "Oneflow", officialWebsite: `https://${domain}/`, domain, logoUrl: null, description: null,
    location: null, organisationType: "Company", relationships: [], updateSources: [], confidence, sourceUrls,
  });
  const resolution = await resolveOwnCompany({ name: "Oneflow" }, {
    fetchHomepage: async (url) => ({ finalUrl: url, html: ACME_HTML }),
    recognize: async () => ({
      state: "matched",
      message: "",
      candidates: [
        candidate("oneflow.com", 92, ["https://oneflow.com/", "https://careers.oneflow.com/", "https://oneflow.com/blog", "https://elsewhere.example/oneflow"]),
        candidate("oneflowapp.io", 66, []),
      ],
    }),
  });
  assert.equal(resolution.state, "proposed");
  assert.equal(resolution.proposals[0].websiteUrl, "https://oneflow.com/");
  same(resolution.proposals[0].sourceHints, ["https://careers.oneflow.com/", "https://oneflow.com/blog"]);
});

test("scan seeds are fetched on the homepage's host and classified into source classes", async () => {
  const { collectCompanyProfileDocuments } = await import("../lib/competitive-intelligence/profile-scan");
  const requested: string[] = [];
  const collection = await collectCompanyProfileDocuments("https://www.acme.example/", {
    productUrls: ["https://acme.example/blog", "https://careers.acme.example/", "https://other.example/blog"],
    fetcher: async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      requested.push(url);
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      const response = new Response("<html><head><title>Acme</title></head><body><p>Acme builds analytics for finance teams and publishes regular product news here.</p></body></html>", { headers: { "content-type": "text/html" } });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  });
  const blog = collection.manifest.find((row) => row.requestedUrl === "https://www.acme.example/blog");
  assert.equal(blog?.sourceClass, "blog");
  assert.ok(!requested.some((url) => url.includes("careers.acme.example") || url.includes("other.example")));
});

// --- Discovery v2: product category, ranking, dismissal feedback ---------------

const GIF_HOME = `<html lang="en"><head><title>Extrabite | Online GIF and motion graphics maker</title>
  <meta name="description" content="Create animated GIFs and short motion graphics in the browser. Built for social media teams."></head>
  <body><h1>Make GIFs in minutes</h1></body></html>`;

function categorySearch(queries: string[]): NonNullable<CiCompetitorDiscoveryDependencies["search"]> {
  return {
    id: "fixture",
    async run(planned, budget) {
      const allowed = planned.slice(0, budget);
      queries.push(...allowed.map((query) => query.query));
      return {
        queriesRun: allowed.length,
        batches: allowed.map((query) => ({
          query,
          items: query.method === "category_search"
            ? [
              { title: "Free GIF Maker | Canva", url: "https://www.canva.com/create/gif-maker/", content: "Make an animated GIF online with Canva." },
              { title: "10 best GIF makers", url: "https://techsite.example/blog/best-gif-makers", content: "1. Canva 2. Remotion 3. Backblaze" },
            ]
            : query.method === "comparison_search"
              ? [{ title: "SEMrush vs Extrabite", url: "https://www.semrush.com/blog/extrabite", content: "SEMrush vs Extrabite for keyword research." }]
              : [],
        })),
      };
    },
  };
}

test("discovery searches the product category the website states, not only the brand name", async () => {
  const queries: string[] = [];
  const run = await discoverCompetitors({ name: "Extrabite", websiteUrl: "https://gifgun.online/" }, {
    search: categorySearch(queries),
    recognize: null,
    fetchPage: async (url) => ({ finalUrl: url, html: GIF_HOME }),
  });
  assert.equal(run.profile.source, "site_text");
  assert.equal(run.profile.category, "online gif and motion graphics maker");
  assert.ok(queries[0].includes("online gif and motion graphics maker"), "the first query is about the category");
  assert.ok(!queries[0].includes("Extrabite"), "the category query does not carry the brand name");
  assert.ok(queries.length <= CI_COMPETITOR_DISCOVERY_MAX_QUERIES);
  const canva = run.candidates.find((candidate) => candidate.normalizedDomain === "canva.com");
  assert.ok(canva, "a product's own page in a category search is a candidate");
  assert.ok(canva!.methods.includes("category_search"));
  assert.equal(run.ranked, false);
});

test("the ranking step scores candidates, drops keyword-only matches and adds listed products", async () => {
  const run = await discoverCompetitors({ name: "Extrabite", websiteUrl: "https://gifgun.online/" }, {
    search: categorySearch([]),
    recognize: async (name) => ({ state: "matched", message: "", candidates: [{
      id: name, name, officialWebsite: `https://${name.toLowerCase()}.dev/`, domain: `${name.toLowerCase()}.dev`, logoUrl: null, description: null, location: null,
      organisationType: "Company", relationships: [], updateSources: [], confidence: 90, sourceUrls: [],
    }] }),
    fetchPage: async (url) => ({ finalUrl: url, html: GIF_HOME }),
    profile: async () => ({ category: "online GIF maker", summary: "Makes GIFs.", audience: "social media teams", searchPhrases: ["online gif maker"], knownCompetitors: [{ name: "Adobe Express", domain: "adobe.com", reason: "Design suite with a GIF maker." }], source: "ai" }),
    rank: async (input) => {
      assert.ok(input.candidates.some((candidate) => candidate.name === "Canva"));
      assert.ok(input.results.length > 0, "the ranking step reads the search results");
      return [
        { name: "Canva", domain: "canva.com", relevance: 92, reason: "Online design tool with a GIF maker for the same audience.", evidenceUrls: [] },
        { name: "Remotion", domain: null, relevance: 78, reason: "Programmatic video and motion graphics.", evidenceUrls: ["https://techsite.example/blog/best-gif-makers"] },
        { name: "SEMrush", domain: "semrush.com", relevance: 8, reason: "SEO software; unrelated to GIF creation.", evidenceUrls: [] },
        { name: "Backblaze", domain: "backblaze.com", relevance: 5, reason: "Cloud storage; unrelated.", evidenceUrls: [] },
      ];
    },
  });
  assert.equal(run.ranked, true);
  same(run.candidates.map((candidate) => [candidate.name, candidate.relevanceScore]), [["Canva", 92], ["Remotion", 78]]);
  assert.equal(run.candidates[0].relevanceReason, "Online design tool with a GIF maker for the same audience.");
  assert.ok(!run.candidates.some((candidate) => /semrush|backblaze/.test(candidate.normalizedDomain)), "unrelated companies are not suggested");
  // The profiling step named Adobe Express, but the ranking step did not confirm it against the search results.
  assert.ok(!run.candidates.some((candidate) => candidate.normalizedDomain === "adobe.com"));
});

test("dismissals are feedback: dismissed companies never return, similar ones drop, and an empty list asks for names", async () => {
  const workspace = await openWorkspace();
  try {
    const db = workspace.db as unknown as D1Database;
    await seedCompany(db, { id: "self", name: "Extrabite", website: "https://gifgun.online/", self: true });
    const draft = (name: string, domain: string, url: string, relevanceScore: number): CiCompetitorCandidateDraft => ({
      name, normalizedDomain: domain, websiteUrl: `https://${domain}/`, methods: ["comparison_search"], occurrenceCount: 1,
      citations: [{ url, title: name, method: "comparison_search" }], relevanceScore, relevanceReason: null,
    });
    const context = { operationId: null, now: now.toISOString(), id: workspace.id, cap: 30, companyByDomain: new Map<string, string>() };
    await workspace.store.upsertCompetitorCandidates([
      draft("SEMrush", "semrush.com", "https://seo.example/list", 60),
      draft("SEO Workflows", "seoworkflows.com", "https://seo.example/list", 58),
      draft("Canva", "canva.com", "https://design.example/gif", 55),
    ], context);
    const service = onboarding(workspace);
    const semrush = (await service.listCandidates()).find((candidate) => candidate.normalizedDomain === "semrush.com")!;
    const ignored = await service.ignoreCandidate(semrush.id);
    assert.equal(ignored.rescored, 1, "the candidate seen only on the same page as the dismissed one is re-ranked");
    assert.equal(ignored.needsManualInput, false);
    same((await workspace.store.listCompetitorCandidates({ states: ["suggested"] })).map((candidate) => [candidate.name, candidate.relevanceScore]), [["Canva", 55], ["SEO Workflows", 28]]);

    // A later run never brings a dismissed company back, and passes dismissals on as negative examples.
    let seen: { dismissed: string[]; seeds: string[] } | null = null;
    const rerun = await onboarding(workspace, { discovery: {
      search: categorySearch([]), recognize: null, fetchPage: async (url) => ({ finalUrl: url, html: GIF_HOME }),
      rank: async (input) => {
        seen = { dismissed: input.feedback.dismissed.map((item) => item.name), seeds: input.feedback.seeds };
        return [{ name: "SEMrush", domain: "semrush.com", relevance: 90, reason: "x", evidenceUrls: [] }, { name: "Canva", domain: "canva.com", relevance: 91, reason: "Direct competitor.", evidenceUrls: [] }];
      },
    } }).discover({ seeds: ["Canva", "Remotion"] });
    same(seen, { dismissed: ["SEMrush"], seeds: ["Canva", "Remotion"] });
    assert.ok(!rerun.suggestions.some((candidate) => candidate.normalizedDomain === "semrush.com"));
    assert.equal(rerun.suggestions[0].name, "Canva");
    assert.equal(rerun.suggestions[0].relevanceScore, 91);
    same((await service.discoveryDirection()).seeds, ["Canva", "Remotion"]);
    assert.equal((await service.discoveryDirection()).profile?.category, "online gif and motion graphics maker");

    // Restore undoes a dismissal; dismissing everything asks for manual input.
    assert.equal((await service.restoreCandidate(semrush.id)).candidate?.state, "suggested");
    let last = { needsManualInput: false };
    for (const candidate of await workspace.store.listCompetitorCandidates({ states: ["suggested"] })) last = await service.ignoreCandidate(candidate.id);
    assert.equal(last.needsManualInput, true);
  } finally {
    await workspace.mf.dispose();
  }
});

test("bulk add creates each selected competitor and reports per-candidate failures", async () => {
  const workspace = await openWorkspace();
  try {
    const db = workspace.db as unknown as D1Database;
    await seedCompany(db, { id: "self", name: "Extrabite", website: "https://gifgun.online/", self: true });
    const context = { operationId: null, now: now.toISOString(), id: workspace.id, cap: 30, companyByDomain: new Map<string, string>() };
    await workspace.store.upsertCompetitorCandidates(["canva.com", "remotion.dev"].map((domain): CiCompetitorCandidateDraft => ({
      name: domain.split(".")[0], normalizedDomain: domain, websiteUrl: `https://${domain}/`, methods: ["category_search"], occurrenceCount: 1, citations: [],
    })), context);
    const ids = (await workspace.store.listCompetitorCandidates()).map((candidate) => candidate.id);
    const result = await onboarding(workspace).addCandidates([...ids, "missing"]);
    assert.equal(result.added.length, 2);
    same(result.failed.map((item) => item.candidateId), ["missing"]);
    assert.equal(await countCompanies(db), 3);
    const companies = await db.prepare("SELECT scan_state AS scanState FROM ci_companies WHERE is_self = 0").all<{ scanState: string }>();
    assert.ok(companies.results.every((company) => company.scanState === "unscanned"), "bulk add does not scan; scans are started in the background");
  } finally {
    await workspace.mf.dispose();
  }
});
