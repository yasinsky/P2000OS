import assert from "node:assert/strict";
import test from "node:test";
import type { AiReasoningRouter } from "../lib/ai-routing/router";
import { AccessPolicy, captureWithLadder, MemoryHostLedger, type EscalationEvent } from "../lib/competitive-intelligence/doc-discovery/access-policy";
import {
  assertSelectable, captureAvailability, createBrowserlessCaptureTransport, createFirecrawlCaptureTransport,
  withProviderFallback,
  type CaptureTransport, type MapOutcome, type PageOutcome,
} from "../lib/competitive-intelligence/doc-discovery/capture-transport";
import { DOC_LIMITS, DocDiscoveryError, redactSecrets, registrableDomain, relatedHostVerdict, type StructureNode, type StructureSnapshot } from "../lib/competitive-intelligence/doc-discovery/domain";
import {
  DocDiscoveryLoop, type DocDiscoveryStore, type HypothesisPage, type HypothesisRecord, type OperationLedger, type VerdictRecord,
} from "../lib/competitive-intelligence/doc-discovery/loop";
import { assertRobotsAllowed, robotsTextFromProviderBody } from "../lib/competitive-intelligence/collection";
import { parseManifest, planReleaseNoteImport } from "../lib/competitive-intelligence/doc-discovery/release-notes-import";
import { validateHypotheses, validateMapping, validateVerdict } from "../lib/competitive-intelligence/doc-discovery/reasoning";
import { assessCompleteness, buildStructureNodes, diffSnapshots, scoreCandidates } from "../lib/competitive-intelligence/doc-discovery/structure";

// --- Fixtures ---------------------------------------------------------------------------

const ROOT = "https://docs.acme.com/help";
const entry = (path: string, title: string | null = path.split("/").pop() ?? "x") => ({ url: `https://docs.acme.com${path}`, title });
const goodEntries = [
  entry("/help", "Help"), entry("/help/billing", "Billing"), entry("/help/reports", "Reports"), entry("/help/admin", "Admin"),
  entry("/help/billing/invoices", "Invoices"), entry("/help/billing/credit-notes", "Credit notes"),
  entry("/help/reports/consolidation", "Consolidation reports"), entry("/help/admin/roles", "Roles and permissions"),
];

let counter = 0;
const newId = () => `id-${++counter}`;

class MemoryStore implements DocDiscoveryStore {
  snapshots: Array<{ snapshot: StructureSnapshot; nodes: StructureNode[] }> = [];
  hypotheses = new Map<string, HypothesisRecord>();
  pages = new Map<string, HypothesisPage>();
  verdicts: VerdictRecord[] = [];
  declared: string[] = [];
  evidence = new Map<string, { title: string; text: string }>();
  mappings = 0;
  async latestSnapshot(companyId: string, rootUrl: string, usableOnly = false) {
    return [...this.snapshots].reverse().find((s) => s.snapshot.companyId === companyId && s.snapshot.rootUrl === rootUrl
      && (!usableOnly || ["complete", "truncated"].includes(s.snapshot.completeness))) ?? null;
  }
  async getSnapshot(id: string) { return this.snapshots.find((s) => s.snapshot.id === id) ?? null; }
  async saveSnapshot(snapshot: StructureSnapshot, nodes: StructureNode[]) { this.snapshots.push({ snapshot, nodes }); }
  async saveMapping() { this.mappings += 1; }
  async declaredHosts() { return this.declared; }
  async declareHost(input: { host: string }) { this.declared.push(input.host); }
  async saveHypothesis(h: HypothesisRecord, pages: HypothesisPage[]) { this.hypotheses.set(h.id, h); for (const p of pages) this.pages.set(p.id, p); }
  async getHypothesis(id: string) {
    const hypothesis = this.hypotheses.get(id);
    return hypothesis ? { hypothesis, pages: [...this.pages.values()].filter((p) => p.hypothesisId === id) } : null;
  }
  async updateHypothesis(id: string, patch: Partial<HypothesisRecord>) { this.hypotheses.set(id, { ...this.hypotheses.get(id)!, ...patch }); }
  async addPages(pages: HypothesisPage[]) { for (const p of pages) this.pages.set(p.id, p); }
  async updatePage(id: string, patch: Partial<HypothesisPage>) { this.pages.set(id, { ...this.pages.get(id)!, ...patch }); }
  async removePages(ids: string[]) { for (const id of ids) this.pages.delete(id); }
  async evidenceTexts(ids: string[]) { return new Map(ids.filter((id) => this.evidence.has(id)).map((id) => [id, this.evidence.get(id)!])); }
  async saveVerdict(record: VerdictRecord) { this.verdicts.push(record); }
  async openHypotheses(before: string) { return [...this.hypotheses.values()].filter((h) => h.createdAt < before); }
}

class MemoryOperations implements OperationLedger {
  active = new Set<string>();
  rows = new Map<string, { key: string; state: string; message: string }>();
  async begin(input: { correlationKey: string }) {
    if (this.active.has(input.correlationKey)) throw new DocDiscoveryError("Active", "SCAN_ALREADY_ACTIVE", 409);
    const id = newId(); this.rows.set(id, { key: input.correlationKey, state: "running", message: "" });
    return id;
  }
  async update(id: string, patch: { state: string; message: string }) { Object.assign(this.rows.get(id)!, patch); }
}

function fakeTransport(provider: "firecrawl" | "browserless", outcomes: Array<Partial<MapOutcome>>): CaptureTransport & { levels: number[] } {
  const levels: number[] = [];
  return {
    provider, levels,
    async mapStructure(_url, { level }) {
      levels.push(level);
      const next = outcomes.length > 1 ? outcomes.shift()! : outcomes[0];
      return { entries: goodEntries, structureSource: "sitemap", transport: provider, httpStatus: 200, body: "", retryAfterMs: null, ...next };
    },
    async fetchPage(url): Promise<PageOutcome> {
      return { httpStatus: 200, finalUrl: url, contentType: "text/html", body: "<html></html>", transport: provider, credits: 1, retryAfterMs: null };
    },
  };
}

function routerFor(handlers: Record<string, (input: Record<string, unknown>) => unknown>, calls: string[] = []) {
  return {
    async execute(request: { workflowId: string; input: Record<string, unknown>; taskId: string }) {
      const key = Object.keys(handlers).find((name) => request.workflowId.startsWith(name));
      calls.push(request.workflowId);
      if (!key) return { status: "failed", taskId: request.taskId, failureCode: "NO_MODEL", unresolvedReason: "No eligible model.", attempts: [] };
      return { status: "completed", taskId: request.taskId, output: handlers[key](request.input), selectedProviderId: "p", selectedModelId: "m", attempts: [{}] };
    },
  } as unknown as AiReasoningRouter;
}

interface Harness { loop: DocDiscoveryLoop; store: MemoryStore; ops: MemoryOperations; clock: { now: number }; transport: ReturnType<typeof fakeTransport>; selected: { tool: "firecrawl" | "browserless" }; collected: string[]; robots: string[]; escalations: EscalationEvent[]; ledger: MemoryHostLedger; acknowledged: { value: boolean } }

function harness(options: { router?: AiReasoningRouter; outcomes?: Array<Partial<MapOutcome>>; robotsDeny?: (url: string) => boolean; ownFeatures?: boolean } = {}): Harness {
  const store = new MemoryStore(); const ops = new MemoryOperations();
  const clock = { now: Date.parse("2026-10-29T10:00:00Z") };
  const transport = fakeTransport("firecrawl", options.outcomes ?? [{}]);
  const selected = { tool: "firecrawl" as "firecrawl" | "browserless" };
  const collected: string[] = []; const robots: string[] = []; const escalations: EscalationEvent[] = [];
  const ledger = new MemoryHostLedger(); const acknowledged = { value: true };
  const policy = new AccessPolicy({ ledger, now: () => clock.now, sleep: async (ms) => { clock.now += ms; }, onEscalation: (e) => { escalations.push(e); } });
  const loop = new DocDiscoveryLoop({
    store, operations: ops, policy, router: options.router,
    captureSettings: { getSelected: async () => selected.tool, setSelected: async (tool) => { selected.tool = tool; } },
    captureTools: { firecrawl: transport },
    acknowledgement: { isAcknowledged: async () => acknowledged.value },
    assertRobots: async (url) => { robots.push(url); if (options.robotsDeny?.(url)) throw Object.assign(new Error("robots"), { code: "ROBOTS_BLOCKED" }); },
    collector: async (url, meta) => { collected.push(url); const evidenceId = `ev-${collected.length}`; store.evidence.set(evidenceId, { title: url, text: `The platform consolidates ledgers and supports automatic intercompany eliminations. ${meta.whySelected}` }); return { evidenceId, manifestId: `m-${collected.length}`, transport: "firecrawl" }; },
    loadReadingInputs: async () => ({ ownFeatures: options.ownFeatures === false ? [] : [{ id: "f1", label: "consolidation" }], vendorOfferings: [{ id: "v1", label: "Reporting suite" }], taxonomy: ["consolidation", "roles"] }),
    now: () => new Date(clock.now), id: newId, hooks: {},
  });
  return { loop, store, ops, clock, transport, selected, collected, robots, escalations, ledger, acknowledged };
}

const company = { companyId: "c1", companyDomain: "acme.com", rootUrl: ROOT, initiator: "tester" };
const nodeIdOf = (nodes: StructureNode[], path: string) => nodes.find((n) => n.normalizedUrl.endsWith(path))!.id;

// --- Domain rules -------------------------------------------------------------------------

test("registrable domain handles multi-label suffixes and the related-host rule (Q3)", () => {
  assert.equal(registrableDomain("support.lucanet.com"), "lucanet.com");
  assert.equal(registrableDomain("a.b.example.co.uk"), "example.co.uk");
  assert.deepEqual(relatedHostVerdict("support.lucanet.com", { companyDomain: "lucanet.com" }), { related: true, via: "company_domain" });
  assert.equal(relatedHostVerdict("release-notes.ctrlprint.com", { companyDomain: "vicosight.com" }).related, false);
  assert.deepEqual(relatedHostVerdict("release-notes.ctrlprint.com", { companyDomain: "vicosight.com", declaredHosts: ["ctrlprint.com"] }), { related: true, via: "declared" });
});

test("secrets are redacted from query strings and literal values", () => {
  assert.equal(redactSecrets("https://x.io/map?token=abc123SECRET&a=1"), "https://x.io/map?token=[redacted]&a=1");
  assert.equal(redactSecrets("failed with sk_live_abcdef", ["sk_live_abcdef"]), "failed with [redacted]");
});

// --- Access policy ------------------------------------------------------------------------

function ladderHarness() {
  const clock = { now: 1_000_000 }; const events: EscalationEvent[] = [];
  const policy = new AccessPolicy({ ledger: new MemoryHostLedger(), now: () => clock.now, sleep: async (ms) => { clock.now += ms; }, onEscalation: (e) => { events.push(e); } });
  return { policy, events, clock };
}

test("the ladder escalates only after a recorded block, never preemptively", async () => {
  const { policy, events } = ladderHarness();
  const levels: number[] = [];
  const ok = await captureWithLadder({ host: "h.com", policy, assertRobots: async () => {}, attempt: async (level) => { levels.push(level); return { httpStatus: 200, body: "fine" }; } });
  assert.equal(ok.level, 0); assert.deepEqual(levels, [0]); assert.equal(events.length, 0);

  const second = ladderHarness(); const seen: number[] = [];
  const result = await captureWithLadder({ host: "b.com", policy: second.policy, assertRobots: async () => {}, attempt: async (level) => { seen.push(level); return level < 2 ? { httpStatus: 403, body: "" } : { httpStatus: 200, body: "ok" }; } })
    .catch((e) => e);
  // Two 403s reach L2; the third consecutive failure would trip the breaker only after 3.
  assert.deepEqual(seen, [0, 1, 2]); assert.equal(result.level, 2);
  assert.deepEqual(second.events.map((e) => [e.from, e.to, e.reason]), [[0, 1, "forbidden"], [1, 2, "forbidden"]]);
  assert.equal(await second.policy.startingLevel("b.com"), 2, "the working level is remembered per host");
});

test("a challenge page escalates, and 429 is retried once after back-off before it counts as a block", async () => {
  const { policy, events } = ladderHarness(); let calls = 0;
  const out = await captureWithLadder({ host: "c.com", policy, assertRobots: async () => {}, attempt: async (level) => { calls += 1; return calls === 1 ? { httpStatus: 200, body: "<title>Just a moment...</title> captcha" } : { httpStatus: 200, body: "real".repeat(10) + String(level) }; } });
  assert.equal(out.level, 1); assert.equal(events[0].reason, "challenge");
  const rate = ladderHarness(); let n = 0;
  const level = await captureWithLadder({ host: "r.com", policy: rate.policy, assertRobots: async () => {}, attempt: async () => { n += 1; return n === 1 ? { httpStatus: 429, body: "", retryAfterMs: 2000 } : { httpStatus: 200, body: "ok" }; } });
  assert.equal(level.level, 0); assert.equal(rate.events.length, 0, "a 429 that clears after back-off is not an escalation");
});

test("robots is evaluated before every attempt and a denial is terminal at every level", async () => {
  const { policy } = ladderHarness(); let robotsCalls = 0; let attempts = 0;
  await assert.rejects(captureWithLadder({
    host: "d.com", policy,
    assertRobots: async () => { robotsCalls += 1; if (robotsCalls >= 3) throw Object.assign(new Error("denied"), { code: "ROBOTS_BLOCKED" }); },
    attempt: async () => { attempts += 1; return { httpStatus: 403, body: "" }; },
  }), (error: { code: string }) => error.code === "ROBOTS_BLOCKED");
  assert.equal(robotsCalls, 3, "robots checked before the L0, L1 and L2 attempt");
  assert.equal(attempts, 2, "the denied third attempt never reached the provider");
});

test("three consecutive failures trip the breaker, block the host for 24 hours and stop further calls", async () => {
  const { policy, clock } = ladderHarness(); let attempts = 0;
  await assert.rejects(captureWithLadder({ host: "e.com", policy, assertRobots: async () => {}, attempt: async () => { attempts += 1; return { httpStatus: 503, body: "" }; } }), (e: { code: string }) => ["HOST_SERVER_ERROR", "HOST_BLOCKED"].includes(e.code));
  for (let i = 0; i < 3; i += 1) await captureWithLadder({ host: "e.com", policy, assertRobots: async () => {}, attempt: async () => { attempts += 1; return { httpStatus: 503, body: "" }; } }).catch(() => {});
  const before = attempts;
  await assert.rejects(captureWithLadder({ host: "e.com", policy, assertRobots: async () => {}, attempt: async () => { attempts += 1; return { httpStatus: 200, body: "ok" }; } }), (e: { code: string }) => e.code === "HOST_BLOCKED");
  assert.equal(attempts, before, "no provider call while blocked");
  clock.now += DOC_LIMITS.breakerHoldMs + 1;
  await captureWithLadder({ host: "e.com", policy, assertRobots: async () => {}, attempt: async () => ({ httpStatus: 200, body: "ok" }) });
});

test("do-not-scan and the daily ceiling refuse the host, and the politeness gap is honoured", async () => {
  const { policy, clock } = ladderHarness();
  await policy.setDoNotScan("n.com", true);
  await assert.rejects(policy.admit("n.com"), (e: { code: string }) => e.code === "HOST_DO_NOT_SCAN");
  await policy.admit("g.com"); const start = clock.now; await policy.admit("g.com");
  assert.ok(clock.now - start >= DOC_LIMITS.minHostGapMs);
  for (let i = 0; i < DOC_LIMITS.hostDailyCeiling; i += 1) await policy.admit("cap.com").catch(() => {});
  await assert.rejects(policy.admit("cap.com"), (e: { code: string }) => e.code === "HOST_DAILY_CEILING");
});

// --- Capture tool ------------------------------------------------------------------------

test("an unconfigured capture tool cannot be selected and there is no cross-provider fallback", async () => {
  assert.equal(captureAvailability({ FIRECRAWL_API_KEY: "k" }).find((o) => o.provider === "browserless")!.available, false);
  assert.throws(() => assertSelectable("browserless", { FIRECRAWL_API_KEY: "k" }), (e: { code: string }) => e.code === "CAPTURE_TOOL_UNAVAILABLE");
  assert.equal(assertSelectable("firecrawl", { FIRECRAWL_API_KEY: "k" }), "firecrawl");
  const h = harness(); h.selected.tool = "browserless"; // selected but not registered
  await assert.rejects(h.loop.startSnapshot(company), (e: { code: string }) => e.code === "CAPTURE_TOOL_UNAVAILABLE");
});

test("the Browserless token is never present in errors, and failures are reported with the redacted URL", async () => {
  const transport = createBrowserlessCaptureTransport({ token: "TOKEN-SECRET-123", fetcher: async (input) => { assert.match(String(input), /token=TOKEN-SECRET-123/); throw new Error(`connect failed ${String(input)}`); } });
  await assert.rejects(transport.mapStructure(ROOT, { level: 0, limit: 10 }), (error: Error) => !error.message.includes("TOKEN-SECRET-123") && /redacted/.test(error.message));
});

test("Browserless uses the documented endpoints, proxy fields and stealth flag by level", async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const transport = createBrowserlessCaptureTransport({ token: "tok-123456", fetcher: async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return String(input).includes("/unblock") ? new Response(JSON.stringify({ content: "<html>ok</html>" }), { status: 200 }) : new Response(JSON.stringify({ ok: true, statusCode: 200, content: "<html/>" }), { status: 200 });
  } });
  for (const level of [0, 1, 2, 3] as const) await transport.fetchPage(ROOT, { level });
  assert.match(calls[0].url, /\/smart-scrape/); assert.doesNotMatch(calls[0].url, /stealth/); assert.equal(calls[0].body.proxy, "datacenter");
  assert.equal(calls[1].body.proxy, "datacenter"); assert.match(calls[2].url, /stealth=true/); assert.equal(calls[2].body.proxy, "residential");
  assert.match(calls[3].url, /\/unblock\?/); assert.match(calls[3].url, /proxy=residential/); assert.equal(calls[3].body.cookies, false); assert.equal(calls[3].body.browserWSEndpoint, false);
});

test("Browserless /map sends the documented body and reads success/links; target status comes from smart-scrape", async () => {
  let mapBody: Record<string, unknown> = {};
  const map = createBrowserlessCaptureTransport({ token: "tok-123456", fetcher: async (_input, init) => { mapBody = JSON.parse(String(init?.body)); return new Response(JSON.stringify({ success: true, links: [{ url: "https://a.com/x", title: "X" }] }), { status: 200 }); } });
  const mapped = await map.mapStructure(ROOT, { level: 0, limit: 9999 });
  assert.equal(mapBody.limit, 5000); assert.equal(mapBody.sitemap, "include"); assert.equal(mapBody.proxy, "datacenter");
  assert.deepEqual(mapped.entries, [{ url: "https://a.com/x", title: "X" }]);
  const blocked = createBrowserlessCaptureTransport({ token: "tok-123456", fetcher: async () => new Response(JSON.stringify({ ok: false, statusCode: 403, content: null }), { status: 200 }) });
  assert.equal((await blocked.fetchPage(ROOT, { level: 0 })).httpStatus, 403, "a target 403 reaches the ladder as a block");
  const noPlan = createBrowserlessCaptureTransport({ token: "tok-123456", fetcher: async () => new Response("{}", { status: 403 }) });
  await assert.rejects(noPlan.mapStructure(ROOT, { level: 0, limit: 5 }), (e: { code: string }) => e.code === "CAPTURE_PROVIDER_FAILED");
});

test("Browserless 402/429 on the provider call fall back to Firecrawl; target statuses and other errors do not", async () => {
  const page = (transport: "firecrawl" | "browserless", httpStatus = 200): PageOutcome => ({ httpStatus, finalUrl: ROOT, contentType: "text/html", body: "<html/>", transport, credits: null, retryAfterMs: null });
  const firecrawl: CaptureTransport & { calls: number } = { provider: "firecrawl", calls: 0, mapStructure: async () => ({ entries: [], structureSource: "sitemap", transport: "firecrawl", httpStatus: 200, body: "", retryAfterMs: null }), fetchPage: async () => { firecrawl.calls += 1; return page("firecrawl"); } };
  for (const status of [402, 429]) {
    firecrawl.calls = 0;
    const browserless = createBrowserlessCaptureTransport({ token: "tok-123456", fetcher: async () => new Response("{}", { status }) });
    await assert.rejects(browserless.fetchPage(ROOT, { level: 0 }), (e: { code: string; message: string }) => e.code === "CAPTURE_PROVIDER_LIMIT" && !e.message.includes("tok-123456"));
    const wrapped = withProviderFallback(browserless, firecrawl);
    assert.equal(wrapped.provider, "browserless");
    assert.equal((await wrapped.fetchPage(ROOT, { level: 0 })).transport, "firecrawl", `HTTP ${status} is served by Firecrawl and recorded as such`);
    assert.equal((await wrapped.mapStructure(ROOT, { level: 0, limit: 5 })).transport, "firecrawl");
  }
  // A target 429/403 inside a successful provider response stays a block signal for the ladder.
  firecrawl.calls = 0;
  const targetBlock = createBrowserlessCaptureTransport({ token: "tok-123456", fetcher: async () => new Response(JSON.stringify({ ok: false, statusCode: 429, content: null }), { status: 200 }) });
  assert.equal((await withProviderFallback(targetBlock, firecrawl).fetchPage(ROOT, { level: 0 })).httpStatus, 429); assert.equal(firecrawl.calls, 0);
  // A credential problem is reported, not hidden behind the other tool.
  const badToken = createBrowserlessCaptureTransport({ token: "tok-123456", fetcher: async () => new Response("{}", { status: 401 }) });
  await assert.rejects(withProviderFallback(badToken, firecrawl).fetchPage(ROOT, { level: 0 }), (e: { code: string }) => e.code === "CAPTURE_PROVIDER_FAILED"); assert.equal(firecrawl.calls, 0);
});

test("after a Browserless limit the primary is skipped for the cooldown, then retried", async () => {
  let clock = 1_000; let primaryCalls = 0; let fallbackCalls = 0;
  const outcome = (transport: "firecrawl" | "browserless"): PageOutcome => ({ httpStatus: 200, finalUrl: ROOT, contentType: "text/html", body: "x", transport, credits: null, retryAfterMs: null });
  const limited = { value: true };
  const primary: CaptureTransport = { provider: "browserless", mapStructure: async () => { throw new Error("unused"); }, fetchPage: async () => { primaryCalls += 1; if (limited.value) throw new DocDiscoveryError("limit", "CAPTURE_PROVIDER_LIMIT", 502); return outcome("browserless"); } };
  const fallback: CaptureTransport = { provider: "firecrawl", mapStructure: async () => { throw new Error("unused"); }, fetchPage: async () => { fallbackCalls += 1; return outcome("firecrawl"); } };
  const wrapped = withProviderFallback(primary, fallback, { cooldownMs: 5_000, now: () => clock });
  await wrapped.fetchPage(ROOT, { level: 0 }); await wrapped.fetchPage(ROOT, { level: 0 });
  assert.equal(primaryCalls, 1, "the second call skips the limited tool"); assert.equal(fallbackCalls, 2);
  clock += 5_001; limited.value = false;
  assert.equal((await wrapped.fetchPage(ROOT, { level: 0 })).transport, "browserless");
});

test("Firecrawl maps provider statuses to block signals instead of throwing", async () => {
  const transport = createFirecrawlCaptureTransport({ map: async () => { throw Object.assign(new Error("forbidden"), { status: 403 }); }, scrape: async () => ({}) });
  assert.equal((await transport.mapStructure(ROOT, { level: 0, limit: 5 })).httpStatus, 403);
});

// --- Structure -----------------------------------------------------------------------------

const built = (entries = goodEntries) => buildStructureNodes({ snapshotId: "s", rootUrl: ROOT, entries, related: { companyDomain: "acme.com" }, id: newId });

test("completeness verdicts: complete, truncated, insufficient (few, untitled, flat), blocked", () => {
  assert.equal(assessCompleteness(built()).completeness, "complete");
  assert.equal(assessCompleteness(built(goodEntries.slice(0, 3))).completeness, "insufficient");
  const untitled = built(goodEntries.map((e, i) => (i === 0 ? e : { ...e, title: null })));
  assert.equal(assessCompleteness(untitled).completeness, "insufficient");
  const flat = built([entry("/help", "Help"), ...[1, 2, 3, 4, 5, 6].map((n) => entry(`/help/a${n}`, `A${n}`))]);
  assert.match(assessCompleteness(flat).reason, /flat/);
  const big = buildStructureNodes({ snapshotId: "s", rootUrl: ROOT, entries: goodEntries, related: { companyDomain: "acme.com" }, id: newId, limits: { maxNodes: 6 } });
  assert.equal(assessCompleteness(big).completeness, "truncated");
  assert.equal(assessCompleteness(built(), { blocked: "robots" }).completeness, "blocked");
});

test("structure building drops off-domain hosts, deep and invalid entries, and stores no bodies", () => {
  const result = built([...goodEntries, { url: "https://other.example.org/help/x", title: "X" }, entry("/help/a/b/c/d", "Deep"), { url: "ftp://bad", title: "Bad" }]);
  assert.equal(result.droppedOffDomain.length, 1); assert.equal(result.droppedDepth, 1); assert.equal(result.droppedInvalid.length, 1);
  assert.ok(result.nodes.every((n) => n.snippet.length <= DOC_LIMITS.snippetChars && !("body" in n)));
  const invoices = result.nodes.find((n) => n.title === "Invoices")!;
  assert.equal(invoices.depth, 2); assert.equal(invoices.navPath, "Help > Billing > Invoices");
});

test("snapshot diff reports added, removed, retitled and moved nodes; identical maps are empty", () => {
  const a = built().nodes; const b = built().nodes;
  assert.equal(diffSnapshots(a, b).isEmpty, true);
  const changed = built([...goodEntries.filter((e) => !e.url.endsWith("/credit-notes") && !e.url.endsWith("/roles")), entry("/help/billing/payments", "Payments"), { ...entry("/help/admin/roles"), title: "Roles" }]).nodes;
  const diff = diffSnapshots(a, changed);
  assert.deepEqual(diff.added.map((n) => n.title), ["Payments"]); assert.deepEqual(diff.removed.map((n) => n.title), ["Credit notes"]); assert.equal(diff.retitled[0].previousTitle, "Roles and permissions");
});

test("deterministic scoring excludes login/legal pages and prefers taxonomy matches", () => {
  const nodes = built([...goodEntries, entry("/help/login", "Log in"), entry("/help/privacy", "Privacy")]).nodes;
  const scores = scoreCandidates(nodes, { taxonomyTerms: ["consolidation"], now: new Date("2026-10-29") });
  assert.equal(scores.find((s) => s.url.endsWith("/login"))!.eligible, false);
  assert.equal(scores[0].url.endsWith("/consolidation"), true);
});

// --- Validators ----------------------------------------------------------------------------

test("mapping validation rejects invented nodes and features and keeps unmapped nodes visible", () => {
  const nodes = built().nodes;
  const raw = {
    taxonomy: [{ branchNodeId: nodeIdOf(nodes, "/billing"), label: "Billing", nodeCount: 2, thinness: "moderate" as const }, { branchNodeId: "ghost", label: "Ghost", nodeCount: 1, thinness: "thin" as const }],
    coverage: { statement: "ok" },
    mappings: [
      { nodeId: nodeIdOf(nodes, "/consolidation"), mappedToKind: "own_feature", mappedToId: "f1", confidence: 80, reason: "same" },
      { nodeId: "ghost", mappedToKind: "none", mappedToId: null, confidence: 10, reason: "x" },
      { nodeId: nodeIdOf(nodes, "/roles"), mappedToKind: "own_feature", mappedToId: "nope", confidence: 70, reason: "x" },
      { nodeId: nodeIdOf(nodes, "/invoices"), mappedToKind: "vendor_offering", mappedToId: "v1", confidence: 140, reason: "x" },
    ],
    documentedNotMarketed: [{ branchNodeId: "ghost", reason: "x" }], marketedNotDocumented: [{ offeringId: "ghost", reason: "x" }], unmappedNodeIds: [],
  };
  const out = validateMapping(raw, { nodes, ownFeatures: [{ id: "f1", label: "c" }], vendorOfferings: [{ id: "v1", label: "r" }] });
  assert.equal(out.mappings.length, 1);
  assert.deepEqual(out.rejections.map((r) => r.code).sort(), ["CONFIDENCE_OUT_OF_RANGE", "UNKNOWN_BRANCH", "UNKNOWN_BRANCH", "UNKNOWN_FEATURE", "UNKNOWN_FEATURE", "UNKNOWN_NODE"].sort());
  assert.ok(out.unmappedNodeIds.includes(nodeIdOf(nodes, "/roles")));
});

test("hypothesis validation rejects invented, ineligible and over-cap candidates and non-falsifiable claims", () => {
  const nodes = built([...goodEntries, entry("/help/login", "Log in")]).nodes;
  const scores = scoreCandidates(nodes, { taxonomyTerms: [], now: new Date("2026-10-29") });
  const base = { mappingNodeIds: [], expectedStage: null, expectedReliability: "C", expectedClaimType: 1, confirmIf: "a", refuteIf: "b" };
  const out = validateHypotheses({ hypotheses: [
    { ...base, statement: "ok", candidateNodeIds: [nodeIdOf(nodes, "/consolidation"), "invented", nodeIdOf(nodes, "/login")] },
    { ...base, statement: "no refute", refuteIf: "", candidateNodeIds: [nodeIdOf(nodes, "/roles")] },
    { ...base, statement: "only invented", candidateNodeIds: ["x"] },
  ] }, { nodes, scores });
  assert.equal(out.hypotheses.length, 1); assert.deepEqual(out.hypotheses[0].candidateNodeIds, [nodeIdOf(nodes, "/consolidation")]);
  assert.deepEqual(out.rejections.map((r) => r.code).sort(), ["INELIGIBLE_CANDIDATE", "INVENTED_CANDIDATE", "INVENTED_CANDIDATE", "NOT_FALSIFIABLE", "NO_VALID_CANDIDATES"].sort());
  const many = validateHypotheses({ hypotheses: Array.from({ length: 12 }, (_, i) => ({ ...base, statement: `h${i}`, candidateNodeIds: [nodeIdOf(nodes, "/consolidation")] })) }, { nodes, scores });
  assert.equal(many.hypotheses.length, DOC_LIMITS.maxHypotheses);
});

test("a strong verdict needs an exact confirm quote and no refute quote; others are downgraded", () => {
  const texts = new Map([["e1", "The system supports automatic eliminations."], ["e2", "Manual journals only."]]);
  const strong = validateVerdict({ verdict: "strong", confidence: 99, confirmQuotes: [{ evidenceId: "e1", quote: "automatic eliminations" }], refuteQuotes: [], rationale: "r" }, texts);
  assert.equal(strong.verdict, "strong"); assert.equal(strong.confidence, DOC_LIMITS.strongConfidenceCap); assert.equal(strong.confirmQuotes[0].start, 20);
  assert.equal(validateVerdict({ verdict: "strong", confidence: 90, confirmQuotes: [{ evidenceId: "e1", quote: "invented text" }], refuteQuotes: [] }, texts).verdict, "inconclusive");
  assert.equal(validateVerdict({ verdict: "strong", confidence: 90, confirmQuotes: [{ evidenceId: "e1", quote: "automatic eliminations" }], refuteQuotes: [{ evidenceId: "e2", quote: "Manual journals only." }] }, texts).verdict, "weak");
  assert.equal(validateVerdict({ verdict: "strong", confidence: 90, confirmQuotes: [{ evidenceId: "outside", quote: "automatic" }], refuteQuotes: [] }, texts).verdict, "inconclusive", "pages outside the approved set cannot be cited");
  assert.equal(validateVerdict({ verdict: "refuted", confidence: 90, confirmQuotes: [], refuteQuotes: [] }, texts).verdict, "inconclusive");
  assert.equal(validateVerdict({ verdict: "refuted", confidence: 95, confirmQuotes: [], refuteQuotes: [{ evidenceId: "e2", quote: "Manual journals only." }] }, texts).verdict, "refuted");
});

// --- Loop -----------------------------------------------------------------------------------

const aiHandlers = (nodesRef: { nodes: StructureNode[] }) => ({
  "ci-doc-mapping": (input: Record<string, unknown>) => {
    const tree = input.tree as Array<{ id: string; title: string; depth: number }>;
    return { taxonomy: [], coverage: { statement: "full" }, mappings: tree.filter((n) => n.title === "Consolidation reports").map((n) => ({ nodeId: n.id, mappedToKind: "own_feature", mappedToId: "f1", confidence: 85, reason: "same feature" })), documentedNotMarketed: [], marketedNotDocumented: [{ offeringId: "v1", reason: "no docs" }], unmappedNodeIds: [] };
  },
  "ci-doc-hypotheses": (input: Record<string, unknown>) => {
    const candidates = input.eligibleCandidates as Array<{ id: string; title: string }>;
    nodesRef.nodes = candidates as unknown as StructureNode[];
    return { hypotheses: [{ statement: "Consolidation supports automatic eliminations.", mappingNodeIds: [], candidateNodeIds: [candidates.find((c) => c.title === "Consolidation reports")!.id, "made-up-id"], confirmIf: "mentions eliminations", refuteIf: "manual only", expectedStage: null, expectedReliability: "C", expectedClaimType: 1 }] };
  },
  "ci-doc-verdict": (input: Record<string, unknown>) => {
    const page = (input.pages as Array<{ evidenceId: string }>)[0];
    return { verdict: "strong", confidence: 80, confirmQuotes: [{ evidenceId: page.evidenceId, quote: "automatic intercompany eliminations" }], refuteQuotes: [], rationale: "stated" };
  },
});

test("insufficient maps stop before AI reading and surface the manual-feed prompt", async () => {
  const calls: string[] = [];
  const h = harness({ router: routerFor({}, calls), outcomes: [{ entries: goodEntries.slice(0, 3) }] });
  const result = await h.loop.run(company);
  assert.equal(result.snapshot.snapshot.completeness, "insufficient"); assert.equal(result.read, null);
  assert.match(result.snapshot.manualFeedPrompt!.reason, /Only 2/); assert.equal(calls.length, 0);
  await assert.rejects(h.loop.read(result.snapshot.snapshot.id), (e: { code: string }) => e.code === "MAP_NOT_USABLE");
});

test("the full loop: map, read, hypotheses, approval gate, collect, test, accept and register", async () => {
  const ref = { nodes: [] as StructureNode[] }; const registered: string[] = [];
  const h = harness({ router: routerFor(aiHandlers(ref)) });
  const result = await h.loop.run(company);
  assert.equal(result.snapshot.snapshot.transport, "firecrawl");
  assert.ok(result.snapshot.nodes.every((n) => !("body" in n)));
  const read = result.read!;
  assert.equal(read.status, "hypotheses"); assert.equal(read.hypotheses.length, 1);
  assert.ok(read.rejections.some((r) => r.code === "INVENTED_CANDIDATE"));
  const { hypothesis, pages } = read.hypotheses[0];
  assert.equal(pages.length, 1); assert.match(pages[0].whySelected, /Consolidation supports automatic eliminations/);
  assert.ok(read.mapping!.mappings.length === 1 && read.mapping!.marketedNotDocumented.length === 1);

  // Nothing is collected before approval.
  await assert.rejects(h.loop.collect(hypothesis.id), (e: { code: string }) => e.code === "APPROVAL_REQUIRED");
  assert.deepEqual(h.collected, []);
  await h.loop.approve({ hypothesisId: hypothesis.id, by: "pmm" });
  assert.equal((await h.loop.collect(hypothesis.id)).collected, 1);
  assert.equal(h.collected.length, 1);

  const tested = await h.loop.test(hypothesis.id);
  assert.equal(tested.status === "tested" && tested.verdict.verdict, "strong");
  assert.equal(h.store.hypotheses.get(hypothesis.id)!.state, "strong");

  (h.loop as unknown as { deps: { hooks: Record<string, unknown> } }).deps.hooks.registerSource = async (input: { url: string }) => { registered.push(input.url); };
  const accepted = await h.loop.review({ hypothesisId: hypothesis.id, decision: "accept", by: "pmm", mode: "monitored" });
  assert.deepEqual(accepted, { state: "accepted", registered: 1 }); assert.equal(registered.length, 1);
});

test("a fabricated quote cannot produce a strong verdict and a refuted hypothesis cannot be accepted", async () => {
  const ref = { nodes: [] as StructureNode[] };
  const handlers = { ...aiHandlers(ref), "ci-doc-verdict": (input: Record<string, unknown>) => { const page = (input.pages as Array<{ evidenceId: string }>)[0]; return { verdict: "refuted", confidence: 90, confirmQuotes: [], refuteQuotes: [{ evidenceId: page.evidenceId, quote: "intercompany eliminations" }], rationale: "x" }; } };
  const h = harness({ router: routerFor(handlers) });
  const { read } = await h.loop.run(company); const id = read!.hypotheses[0].hypothesis.id;
  await h.loop.approve({ hypothesisId: id, by: "pmm" }); await h.loop.collect(id);
  const tested = await h.loop.test(id);
  assert.equal(tested.status === "tested" && tested.verdict.verdict, "refuted");
  assert.equal(h.store.hypotheses.get(id)!.state, "refuted", "refuted results are retained");
  await assert.rejects(h.loop.review({ hypothesisId: id, decision: "accept", by: "pmm" }), (e: { code: string }) => e.code === "REFUTED_NOT_ACCEPTABLE");
  await assert.rejects(h.loop.review({ hypothesisId: id, decision: "reject", by: "pmm" }), (e: { code: string }) => e.code === "REASON_REQUIRED");
  assert.equal((await h.loop.review({ hypothesisId: id, decision: "reject", by: "pmm", reason: "stale" })).state, "rejected");
});

test("with no eligible model the PMM can still snapshot, see deterministic candidates, add manual links, approve and collect", async () => {
  const h = harness({ router: routerFor({}) });
  const { read, snapshot } = await h.loop.run(company);
  assert.equal(read!.mode, "deterministic"); assert.ok(read!.unresolvedReason);
  const det = read!.hypotheses[0]; assert.equal(det.hypothesis.origin, "deterministic");
  assert.ok(det.pages.every((p) => /Deterministic/.test(p.whySelected)));
  const manual = await h.loop.addManualLinks({ ...company, links: [{ url: "https://docs.acme.com/help/extra", note: "Process description" }], mode: "single_page", hypothesisId: det.hypothesis.id });
  assert.equal(manual.accepted.length, 1);
  await h.loop.approve({ hypothesisId: det.hypothesis.id, by: "pmm" });
  const collected = await h.loop.collect(det.hypothesis.id);
  assert.equal(collected.collected, det.pages.length + 1);
  await assert.rejects(h.loop.test(det.hypothesis.id), (e: { code: string }) => e.code === "NOT_FALSIFIABLE");
  assert.ok(snapshot.snapshot.id);
});

test("manual links pass the same boundary and every failure is reported with a reason", async () => {
  const h = harness({ router: routerFor({}), robotsDeny: (url) => url.includes("/private") });
  const result = await h.loop.addManualLinks({ ...company, mode: "single_page", links: [
    { url: "https://docs.acme.com/help/ok", note: "Why" }, { url: "https://docs.acme.com/private/area" }, { url: "https://evil.example.org/x" },
    { url: "http://127.0.0.1/admin" }, { url: "not a url" },
  ] });
  assert.deepEqual(result.accepted, ["https://docs.acme.com/help/ok"]);
  assert.deepEqual(result.failed.map((f) => f.code).sort(), ["HOST_NOT_DECLARED", "INVALID_URL", "PRIVATE_DESTINATION_BLOCKED", "ROBOTS_BLOCKED"]);
  assert.equal(result.hypothesis!.hypothesis.origin, "manual");
  await assert.rejects(h.loop.addManualLinks({ ...company, mode: "single_page", links: Array.from({ length: 26 }, (_, i) => ({ url: `https://docs.acme.com/p${i}` })) }), (e: { code: string }) => e.code === "TOO_MANY_LINKS");
});

test("a structure-root manual link maps a new root and an insufficient one is reported, not dropped", async () => {
  const h = harness({ router: routerFor({}), outcomes: [{ entries: goodEntries.slice(0, 2) }] });
  const result = await h.loop.addManualLinks({ ...company, mode: "structure_root", links: [{ url: "https://docs.acme.com/help/process" }] });
  assert.equal(result.snapshots.length, 1); assert.equal(result.snapshots[0].usable, false);
});

test("cross-domain hosts are rejected until a reviewer declares them, and the declaration is retained", async () => {
  const h = harness({ router: routerFor({}) });
  const other = { ...company, companyDomain: "vicosight.com", rootUrl: "https://release-notes.ctrlprint.com/help" };
  await assert.rejects(h.loop.startSnapshot(other), (e: { code: string }) => e.code === "HOST_NOT_DECLARED");
  await assert.rejects(h.loop.declareHost({ companyId: "c1", host: "ctrlprint.com", note: "", by: "pmm" }), (e: { code: string }) => e.code === "DECLARATION_NOTE_REQUIRED");
  await h.loop.declareHost({ companyId: "c1", host: "ctrlprint.com", note: "Former brand CtrlPrint", by: "pmm" });
  assert.deepEqual(h.store.declared, ["ctrlprint.com"]);
  const result = await h.loop.startSnapshot({ ...other, rootUrl: "https://release-notes.ctrlprint.com/help" });
  assert.ok(result.snapshot.id);
});

test("snapshots are append-only, linked by parent, and limited to one per root per 24 hours unless forced", async () => {
  const h = harness({ router: routerFor({}) });
  const first = await h.loop.startSnapshot(company);
  await assert.rejects(h.loop.startSnapshot(company), (e: { code: string }) => e.code === "SNAPSHOT_TOO_RECENT");
  const second = await h.loop.startSnapshot({ ...company, force: true });
  assert.equal(second.snapshot.parentSnapshotId, first.snapshot.id);
  assert.equal(h.store.snapshots.length, 2); assert.notEqual(first.snapshot.id, second.snapshot.id);
});

test("an active operation and a missing acknowledgement both block a new scan", async () => {
  const h = harness({ router: routerFor({}) });
  h.acknowledged.value = false;
  await assert.rejects(h.loop.startSnapshot(company), (e: { code: string }) => e.code === "POLICY_ACKNOWLEDGEMENT_REQUIRED");
  h.acknowledged.value = true; h.ops.active.add(`doc-discovery:c1:${ROOT}`);
  await assert.rejects(h.loop.startSnapshot(company), (e: { code: string }) => e.code === "SCAN_ALREADY_ACTIVE");
});

test("a robots denial or an exhausted ladder yields a blocked snapshot and the manual-feed prompt", async () => {
  const denied = harness({ router: routerFor({}), robotsDeny: () => true });
  const result = await denied.loop.startSnapshot(company);
  assert.equal(result.snapshot.completeness, "blocked"); assert.ok(result.manualFeedPrompt);
  const walled = harness({ router: routerFor({}), outcomes: [{ httpStatus: 403, entries: [] }] });
  const blocked = await walled.loop.startSnapshot(company);
  assert.equal(blocked.snapshot.completeness, "blocked");
  assert.deepEqual(walled.escalations.map((e) => e.to), [1, 2]);
});

test("refresh over an unchanged site yields an empty diff, no AI call and no new evidence; additions reach AI only for new nodes", async () => {
  const calls: string[] = []; const ref = { nodes: [] as StructureNode[] };
  const h = harness({ router: routerFor(aiHandlers(ref), calls) });
  await h.loop.startSnapshot(company);
  const unchanged = await h.loop.refresh(company);
  assert.equal(unchanged.snapshot.diff!.isEmpty, true); assert.equal(unchanged.read!.status, "no_changes");
  assert.equal(calls.length, 0); assert.deepEqual(h.collected, []);

  h.transport.mapStructure = async () => ({ entries: [...goodEntries, entry("/help/reports/forecasting", "Forecasting reports")], structureSource: "sitemap", transport: "firecrawl", httpStatus: 200, body: "", retryAfterMs: null });
  const changed = await h.loop.refresh(company);
  assert.deepEqual(changed.snapshot.diff!.added.map((n) => n.title), ["Forecasting reports"]);
  const sent = ref.nodes.map((n) => n.title);
  assert.ok(sent.includes("Forecasting reports") && !sent.includes("Invoices"), "the AI sees only the changed branch");
});

test("the transport is fixed at job start: toggling during a job does not change it", async () => {
  const h = harness({ router: routerFor({}) });
  const result = await h.loop.startSnapshot(company);
  h.selected.tool = "browserless";
  assert.equal(result.snapshot.transport, "firecrawl");
});

test("unreviewed hypotheses expire after 30 days and stay visible", async () => {
  const ref = { nodes: [] as StructureNode[] };
  const h = harness({ router: routerFor(aiHandlers(ref)) });
  const { read } = await h.loop.run(company); const id = read!.hypotheses[0].hypothesis.id;
  assert.equal((await h.loop.expireStale()).expired, 0);
  h.clock.now += DOC_LIMITS.hypothesisExpiryMs + 86_400_000;
  assert.equal((await h.loop.expireStale()).expired, 1);
  assert.equal(h.store.hypotheses.get(id)!.state, "expired");
  assert.ok(h.store.hypotheses.has(id));
});

// --- Release-notes import --------------------------------------------------------------------

const noteFile = (id: string, hash: string, edited = "2026-10-01", extra = "") =>
  ({ fileName: `${id}.md`, text: `---\nid: ${id}\nvendor: Acme\ntype: release\nproduct: "Acme Cloud"\nsource_url: https://acme.com/notes/${id}\npublished: 2026-09-30\nlast_edited: ${edited}\ncontent_hash: ${hash}\n${extra}---\n# Release ${id}\nNew consolidation engine.\n` });

test("release-notes import dedups by content_hash, reports malformed files and refreshes only changed entries", () => {
  const plan = planReleaseNoteImport([noteFile("a", "h1"), noteFile("b", "h2"), noteFile("c", "h1"), { fileName: "bad.md", text: "no frontmatter" }, { fileName: "worse.md", text: "---\nid: x\n---\nbody" }], { existingHashes: new Set(["h2"]) });
  assert.deepEqual(plan.create.map((e) => e.id), ["a"]); assert.deepEqual(plan.duplicates.map((e) => e.id).sort(), ["b", "c"]);
  assert.deepEqual(plan.malformed.map((m) => m.fileName).sort(), ["bad.md", "worse.md"]);
  assert.equal(plan.eventHints.length, 1);

  const manifest = parseManifest(JSON.stringify({ entries: [{ id: "a", last_edited: "2026-10-01", content_hash: "h1" }, { id: "b", last_edited: "2026-10-01", content_hash: "h2" }] }));
  assert.ok(manifest.ok);
  const refresh = planReleaseNoteImport([noteFile("a", "h1"), noteFile("b", "h2b", "2026-10-20"), noteFile("d", "h4")], { existingHashes: new Set(), baseline: manifest.ok ? manifest.baseline : undefined });
  assert.deepEqual(refresh.newVersions.map((e) => e.id), ["b"]); assert.deepEqual(refresh.create.map((e) => e.id), ["d"]); assert.deepEqual(refresh.duplicates.map((e) => e.id), ["a"]);
  assert.equal(parseManifest("nope").ok, false);
});

// --- robots.txt through the capture tool -------------------------------------------------------

const forbiddenRobots = async () => new Response("denied", { status: 403 });

test("a 403 on robots.txt is read through the capture tool and its rules are obeyed", async () => {
  const allow = await assertRobotsAllowed(forbiddenRobots, new URL("https://www.acme.com/solutions"), async () => "User-agent: *\nDisallow: /admin\n");
  assert.equal(allow, true);
  await assert.rejects(assertRobotsAllowed(forbiddenRobots, new URL("https://www.acme.com/admin/x"), async () => "User-agent: *\nDisallow: /admin\n"),
    (e: { code: string; message: string }) => e.code === "ROBOTS_BLOCKED" && /disallowed/.test(e.message));
});

test("an unreadable provider robots.txt, a throwing provider or no fallback still blocks", async () => {
  for (const fallback of [async () => null, async () => { throw new Error("provider down"); }, undefined]) {
    await assert.rejects(assertRobotsAllowed(forbiddenRobots, new URL("https://www.acme.com/"), fallback), (e: { code: string }) => e.code === "ROBOTS_BLOCKED");
  }
});

test("the fallback is not consulted when the plain robots.txt request succeeds", async () => {
  let called = false;
  const ok = await assertRobotsAllowed(async () => new Response("User-agent: *\nAllow: /", { status: 200 }), new URL("https://www.acme.com/"), async () => { called = true; return null; });
  assert.equal(ok, true); assert.equal(called, false);
});

test("provider-wrapped robots.txt is reduced to plain text and non-robots bodies are rejected", () => {
  assert.equal(robotsTextFromProviderBody("<html><body><pre>User-agent: *\nDisallow: /admin&amp;x</pre></body></html>"), "User-agent: *\nDisallow: /admin&x");
  assert.equal(robotsTextFromProviderBody("User-agent: *\nAllow: /"), "User-agent: *\nAllow: /");
  assert.equal(robotsTextFromProviderBody("<html><title>Just a moment...</title></html>"), null);
  assert.equal(robotsTextFromProviderBody(""), null);
});

test("blocked and insufficient snapshots do not hold the 24-hour window or become the diff baseline", async () => {
  const h = harness({ router: routerFor({}), outcomes: [{ entries: goodEntries.slice(0, 2) }, {}] });
  const bad = await h.loop.startSnapshot(company);
  assert.equal(bad.snapshot.completeness, "insufficient");
  const retry = await h.loop.startSnapshot(company); // no force needed
  assert.equal(retry.snapshot.completeness, "complete");
  assert.equal(retry.snapshot.parentSnapshotId, null, "an unusable map is never the parent for diffing");
  await assert.rejects(h.loop.startSnapshot(company), (e: { code: string }) => e.code === "SNAPSHOT_TOO_RECENT");
});

test("the raised limits apply", () => {
  assert.equal(DOC_LIMITS.maxNodes, 1000); assert.equal(DOC_LIMITS.maxCandidatesPerLoop, 30); assert.equal(DOC_LIMITS.hostDailyCeiling, 200);
  assert.equal(DOC_LIMITS.maxHypotheses, 8); assert.equal(DOC_LIMITS.maxCandidatesPerHypothesis, 5);
});

test("rejecting a hypothesis closes its collected pages and a refuted set cannot register", async () => {
  const ref = { nodes: [] as StructureNode[] }; const closed: string[][] = [];
  const h = harness({ router: routerFor(aiHandlers(ref)) });
  (h.loop as unknown as { deps: { hooks: Record<string, unknown> } }).deps.hooks.closePages = async (input: { evidenceIds: string[] }) => { closed.push(input.evidenceIds); };
  const { read } = await h.loop.run(company); const id = read!.hypotheses[0].hypothesis.id;
  await h.loop.approve({ hypothesisId: id, by: "pmm" }); await h.loop.collect(id);
  await h.loop.review({ hypothesisId: id, decision: "reject", by: "pmm", reason: "not relevant" });
  assert.equal(closed.length, 1); assert.equal(closed[0].length, 1);
});

test("accepting passes the collected evidence to the knowledge proposal hook and marks it assessed", async () => {
  const ref = { nodes: [] as StructureNode[] }; const seen: { assessed: string[]; proposed: string[] } = { assessed: [], proposed: [] };
  const h = harness({ router: routerFor(aiHandlers(ref)) });
  const hooks = (h.loop as unknown as { deps: { hooks: Record<string, unknown> } }).deps.hooks;
  hooks.markEvidenceAssessed = async (ids: string[]) => { seen.assessed.push(...ids); };
  hooks.proposeKnowledge = async (input: { evidenceIds: string[]; limit: number }) => { seen.proposed.push(...input.evidenceIds); assert.equal(input.limit, 12); };
  const { read } = await h.loop.run(company); const id = read!.hypotheses[0].hypothesis.id;
  await h.loop.approve({ hypothesisId: id, by: "pmm" }); await h.loop.collect(id); await h.loop.test(id);
  await h.loop.review({ hypothesisId: id, decision: "accept", by: "pmm" });
  assert.deepEqual(seen.assessed, seen.proposed); assert.equal(seen.assessed.length, 1);
});

test("a site's robots.txt is fetched once for many pages, and a disallowed path stays disallowed from the kept copy", async () => {
  const { clearRobotsCache } = await import("../lib/competitive-intelligence/collection");
  const realFetch = globalThis.fetch;
  let robotsFetches = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/robots.txt")) { robotsFetches += 1; return new Response("User-agent: *\nDisallow: /private\n", { status: 200 }); }
    return new Response("", { status: 404 });
  }) as typeof fetch;
  try {
    clearRobotsCache();
    const origin = "https://robots-cache-test.example";
    assert.equal(await assertRobotsAllowed(globalThis.fetch, new URL(`${origin}/a`)), true);
    assert.equal(await assertRobotsAllowed(globalThis.fetch, new URL(`${origin}/b`)), true);
    await assert.rejects(assertRobotsAllowed(globalThis.fetch, new URL(`${origin}/private/x`)), (e: { code: string }) => e.code === "ROBOTS_BLOCKED");
    assert.equal(robotsFetches, 1);
    // An injected fetcher is never served from the kept copy.
    let injected = 0;
    await assertRobotsAllowed((async () => { injected += 1; return new Response("User-agent: *\nDisallow:\n", { status: 200 }); }) as typeof fetch, new URL(`${origin}/a`));
    assert.equal(injected, 1);
  } finally {
    globalThis.fetch = realFetch;
    clearRobotsCache();
  }
});
