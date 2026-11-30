import { providerKey } from "../../credentials/runtime";
import { perWorkspace, workspaceDb } from "../../workspace/server";
import { createFirecrawlSdkClient } from "../firecrawl-client";
import { D1UsageEventTelemetry } from "../../ai-telemetry/d1-usage-telemetry";
import { captureCredits } from "./capture-credits";
import { assertRobotsAllowed, robotsTextFromProviderBody, SourceAcquisitionError, type RobotsFallback } from "../collection";
import { extractHtmlDocument, sha256 } from "../content";
import { recordDecision } from "../feedback";
import { getCiRepository } from "../repository";
import { getCompetitiveIntelligenceService } from "../service";
import { AccessPolicy, captureWithLadder } from "./access-policy";
import {
  createBrowserlessCaptureTransport, createFirecrawlCaptureTransport, resolveJobTransport, withProviderFallback,
  type CaptureToolRegistry, type CaptureTransport, type FirecrawlMapClient,
} from "./capture-transport";
import { DocDiscoveryError, hostOf, normalizeNodeUrl, redactSecrets, type CaptureProvider } from "./domain";
import { DocDiscoveryLoop, type OperationLedger, type PageCollector } from "./loop";
import { D1CaptureSettings, D1DocDiscoveryStore, D1HostLedger, D1PolicyAcknowledgement } from "./repository";

/** Production wiring for documentation discovery: D1 persistence, configured capture tools, Cost Lab usage. */

const ACTIVE_WINDOW_MS = 15 * 60 * 1000;

function withUsage(transport: CaptureTransport, db: D1Database, secrets: string[]): CaptureTransport {
  const telemetry = new D1UsageEventTelemetry(db);
  const report = async (task: string, model: string, ok: boolean, startedAt: number, pages: number, credits = 0) => {
    // Counts and status only: no URLs, snapshots, bodies or quotes reach telemetry.
    try {
      await telemetry.reportUsageEvent({
        external_event_id: `${transport.provider}:${crypto.randomUUID()}`, timestamp: new Date().toISOString(), project: "pmm-os",
        module: "competitor-intelligence", workflow: "documentation-discovery", task, provider: transport.provider, model,
        environment: process.env.NODE_ENV === "production" ? "production" : "development",
        usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, image_units: 0, audio_units: 0, tool_calls: 1, page_count: pages, search_count: 0, credit_count: credits, browser_minutes: 0 },
        latency_ms: Date.now() - startedAt, retry_count: 0, status: ok ? "success" : "failed", trace_id: crypto.randomUUID(), metadata: { operation: task }, raw_usage: {},
      });
    } catch (error) {
      console.error(redactSecrets(error instanceof Error ? error.message : "telemetry failed", secrets));
    }
  };
  return {
    provider: transport.provider,
    async mapStructure(url, options) {
      const startedAt = Date.now();
      const result = await transport.mapStructure(url, options).catch(async (error) => { await report("structure-map", `${transport.provider}-map`, false, startedAt, 0); throw error; });
      await report("structure-map", `${transport.provider}-map`, result.httpStatus < 400, startedAt, result.entries.length, captureCredits(transport.provider, null, Date.now() - startedAt));
      return result;
    },
    async fetchPage(url, options) {
      const startedAt = Date.now();
      const result = await transport.fetchPage(url, options).catch(async (error) => { await report("page-capture", `${transport.provider}-page`, false, startedAt, 0); throw error; });
      await report("page-capture", `${transport.provider}-page`, result.httpStatus < 400, startedAt, 1, captureCredits(transport.provider, result.credits, Date.now() - startedAt));
      return result;
    },
  };
}

export function configuredCaptureTools(): CaptureToolRegistry {
  const db = workspaceDb();
  const registry: CaptureToolRegistry = {};
  const firecrawlKey = providerKey("firecrawl");
  if (firecrawlKey) {
    registry.firecrawl = withUsage(createFirecrawlCaptureTransport(createFirecrawlSdkClient({ apiKey: firecrawlKey, timeoutMs: 20_000 }) as unknown as FirecrawlMapClient, [firecrawlKey]), db, [firecrawlKey]);
  }
  const browserlessToken = providerKey("browserless");
  if (browserlessToken) {
    const browserless = withUsage(createBrowserlessCaptureTransport({ token: browserlessToken, baseUrl: process.env.COMPETITIVE_INTELLIGENCE_BROWSERLESS_BASE_URL?.trim() || undefined }), db, [browserlessToken]);
    // A Browserless plan/rate limit (402/429) moves to Firecrawl when it is configured; each tool still records its own usage.
    registry.browserless = registry.firecrawl ? withProviderFallback(browserless, registry.firecrawl) : browserless;
  }
  return registry;
}

function d1Operations(): OperationLedger {
  const repository = getCiRepository();
  const db = workspaceDb();
  return {
    async begin(input) {
      const cutoff = new Date(Date.now() - ACTIVE_WINDOW_MS).toISOString();
      const active = await db.prepare("SELECT id FROM ci_operations WHERE operation_type = 'doc_discovery' AND correlation_key LIKE ? AND state IN ('queued','running') AND COALESCE(heartbeat_at, created_at) > ? LIMIT 1")
        .bind(`${input.correlationKey}:%`, cutoff).first();
      if (active) throw new DocDiscoveryError("A documentation scan for this root is already running.", "SCAN_ALREADY_ACTIVE", 409);
      const id = crypto.randomUUID(); const now = new Date().toISOString();
      await repository.createOperation({
        id, operationType: input.operationType, parentOperationId: null, correlationKey: `${input.correlationKey}:${id}`, retryOfId: null,
        companyId: input.companyId, sourceId: null, evidenceId: null, scanId: null, analysisId: null, proposalId: null, briefId: null,
        state: "running", stage: "mapping", completedUnits: 0, totalUnits: null, message: input.message, safeErrorCode: null, retryable: false,
        attemptCount: 1, initiator: input.initiator, createdAt: now, startedAt: now, heartbeatAt: now, completedAt: null, resultRoute: null, resolvedByOperationId: null,
      });
      return id;
    },
    async update(id, patch) {
      const done = ["succeeded", "failed", "blocked", "unresolved", "stale"].includes(patch.state);
      await repository.updateOperation(id, {
        state: patch.state as never, stage: patch.stage, message: patch.message, completedUnits: patch.completedUnits, totalUnits: patch.totalUnits ?? undefined,
        safeErrorCode: patch.safeErrorCode ?? null, heartbeatAt: new Date().toISOString(), completedAt: done ? new Date().toISOString() : null, resultRoute: patch.resultRoute ?? null,
      });
    },
  };
}

/** Collects one approved page through the selected capture tool and the policy ladder into immutable evidence. */
function d1Collector(policy: AccessPolicy, captureSettings: D1CaptureSettings, tools: CaptureToolRegistry): PageCollector {
  const repository = getCiRepository();
  return async (rawUrl, meta) => {
    const url = normalizeNodeUrl(rawUrl);
    const transport = await resolveJobTransport(captureSettings, tools);
    const assertRobots = async () => {
      if (!(await assertRobotsAllowed(fetch, new URL(url), buildRobotsFallback(policy, captureSettings, tools)))) throw new SourceAcquisitionError("The site’s robots policy could not be retrieved.", "ROBOTS_UNAVAILABLE");
    };
    const { result, level } = await captureWithLadder({ host: hostOf(url), policy, assertRobots, attempt: (lvl) => transport.fetchPage(url, { level: lvl }) });
    if (result.httpStatus >= 400) throw new SourceAcquisitionError(`The page returned HTTP ${result.httpStatus}.`, "SOURCE_HTTP_ERROR", result.httpStatus);
    const extracted = /html/i.test(result.contentType) ? extractHtmlDocument(result.body) : { title: new URL(url).hostname, language: null, text: result.body.trim() };
    if (!extracted.text) throw new SourceAcquisitionError("No readable evidence text could be extracted.", "EMPTY_EXTRACTED_CONTENT", result.httpStatus);
    // Link the evidence to a register source (reused when the URL is already registered). Evidence is
    // immutable, so the source must exist before the row is written; it starts as "collect once".
    const service = getCompetitiveIntelligenceService();
    const existing = (await repository.listSources(meta.companyId)).find((source) => source.canonicalUrl === url);
    const source = existing ?? await service.createSource(meta.companyId, { url, label: (extracted.title || new URL(url).hostname).slice(0, 160), sourceType: "product_documentation" });
    if (!existing) await service.updateSourceRegister(source.id, { monitoringState: "collect_once", registerNote: meta.whySelected.slice(0, 500) });
    await workspaceDb().prepare("UPDATE ci_sources SET discovered_via = 'documentation_discovery', hypothesis_id = ?, why_selected = ?, last_snapshot_id = ? WHERE id = ?")
      .bind(meta.hypothesisId, meta.whySelected, meta.snapshotId, source.id).run();
    const latest = await workspaceDb().prepare("SELECT id, version_number FROM ci_evidence WHERE source_id = ? ORDER BY version_number DESC LIMIT 1").bind(source.id).first<{ id: string; version_number: number }>();
    const evidenceId = crypto.randomUUID();
    await repository.insertEvidence({
      id: evidenceId, companyId: meta.companyId, sourceId: source.id, versionNumber: (latest?.version_number ?? 0) + 1, previousEvidenceId: latest?.id ?? null, duplicateOfId: null,
      originalUrl: url, canonicalUrl: url, title: extracted.title || new URL(url).hostname, author: null, language: extracted.language,
      mediaType: "text/html", publishedAt: null, retrievedAt: new Date().toISOString(), originalContent: result.body, normalizedContent: extracted.text,
      originalHash: await sha256(result.body), normalizedHash: await sha256(extracted.text),
      metadata: { transport: result.transport, escalationLevel: level, discoveredVia: "documentation_discovery", origin: meta.origin, hypothesisId: meta.hypothesisId, whySelected: meta.whySelected },
    });
    // The hypothesis page row is the manifest for this collection; ci_scan_manifest needs a profile scan run.
    return { evidenceId, manifestId: `page:${meta.hypothesisId}:${evidenceId}`, transport: result.transport };
  };
}

/**
 * robots.txt through the workspace-selected capture tool, escalating (stealth, then proxy) only
 * after a recorded block. robots.txt itself is exempt from the robots check; the rules it contains
 * are then enforced by the caller. No cross-provider fallback: an unconfigured tool yields null.
 */
function buildRobotsFallback(policy: AccessPolicy, captureSettings: D1CaptureSettings, tools: CaptureToolRegistry): RobotsFallback {
  return async (robotsUrl) => {
    try {
      const transport = await resolveJobTransport(captureSettings, tools);
      const { result } = await captureWithLadder({
        host: hostOf(robotsUrl), policy, assertRobots: async () => {},
        attempt: (level) => transport.fetchPage(robotsUrl, { level }),
      });
      return result.httpStatus >= 200 && result.httpStatus < 300 ? robotsTextFromProviderBody(result.body) : null;
    } catch {
      return null;
    }
  };
}

export function getServerRobotsFallback(): RobotsFallback {
  const db = workspaceDb();
  const ledger = new D1HostLedger(db);
  const policy = new AccessPolicy({ ledger, onEscalation: (event) => ledger.logEscalation({ host: event.host, from: event.from, to: event.to, reason: event.reason, at: event.at }) });
  return buildRobotsFallback(policy, new D1CaptureSettings(db), configuredCaptureTools());
}

async function sourceIdOf(evidenceId: string) {
  const row = await workspaceDb().prepare("SELECT source_id FROM ci_evidence WHERE id = ?").bind(evidenceId).first<{ source_id: string | null }>();
  return row?.source_id ?? null;
}

/** Accept/reject effects on the existing register, review queue and feedback ledger. */
function docHooks(): NonNullable<ConstructorParameters<typeof DocDiscoveryLoop>[0]["hooks"]> {
  const repository = getCiRepository();
  return {
    async registerSource(input) {
      const sourceId = await sourceIdOf(input.evidenceId);
      if (!sourceId) return;
      await getCompetitiveIntelligenceService().updateSourceRegister(sourceId, {
        monitoringState: input.mode === "monitored" ? "monitor" : "collect_once",
        registerNote: (input.note?.trim() || input.whySelected).slice(0, 500),
      });
    },
    async markEvidenceAssessed(evidenceIds, at) {
      for (const evidenceId of evidenceIds) await repository.setEvidenceReviewState({ evidenceId, reviewStatus: "assessed", now: at });
    },
    async proposeKnowledge({ evidenceIds, hypothesis, limit }) {
      // Up to `limit` candidates overall: each proposal run is bounded and lands in the existing review queue.
      for (const evidenceId of evidenceIds.slice(0, Math.max(1, Math.min(limit, 5)))) {
        try {
          await getCompetitiveIntelligenceService().proposeProfileUpdate(evidenceId, { context: `Documentation hypothesis: ${hypothesis.statement}` });
        } catch (error) {
          console.error(JSON.stringify({ component: "doc_discovery", code: "KNOWLEDGE_PROPOSAL_FAILED", message: error instanceof Error ? error.message : "unknown" }));
        }
      }
    },
    async closePages({ evidenceIds }) {
      for (const evidenceId of evidenceIds) {
        const sourceId = await sourceIdOf(evidenceId);
        if (sourceId) await getCompetitiveIntelligenceService().updateSourceRegister(sourceId, { monitoringState: "ignore" }).catch(() => undefined);
      }
    },
    async recordFeedback({ hypothesisId, decision, reason }) {
      await recordDecision(repository, { entityType: "documentation_hypothesis", entityId: hypothesisId, decision, reason, comment: `Documentation hypothesis ${decision === "accept" ? "accepted" : "rejected"}.` }, { id: () => crypto.randomUUID(), now: () => new Date() });
    },
  };
}

/** Daily cron: expires hypotheses unreviewed for 30 days. */
export async function expireStaleHypotheses() {
  return getDocDiscoveryServices().loop.expireStale();
}

const loops = new Map<string, DocDiscoveryLoop>();

export function getDocDiscoveryServices() {
  const db = workspaceDb();
  const ledger = new D1HostLedger(db);
  const policy = new AccessPolicy({ ledger, onEscalation: (event) => ledger.logEscalation({ host: event.host, from: event.from, to: event.to, reason: event.reason, at: event.at }) });
  const captureSettings = new D1CaptureSettings(db);
  const acknowledgement = new D1PolicyAcknowledgement(db);
  const store = new D1DocDiscoveryStore(db);
  const tools = configuredCaptureTools();
  const loop = perWorkspace(loops, () => new DocDiscoveryLoop({
    store, operations: d1Operations(), captureSettings, captureTools: tools, policy, acknowledgement,
    assertRobots: async (url) => {
      if (!(await assertRobotsAllowed(fetch, new URL(url), buildRobotsFallback(policy, captureSettings, tools)))) throw new SourceAcquisitionError("The site’s robots policy could not be retrieved.", "ROBOTS_UNAVAILABLE");
    },
    collector: d1Collector(policy, captureSettings, tools),
    loadReadingInputs: async (companyId) => {
      const repository = getCiRepository();
      const company = await repository.getCompany(companyId);
      const own = await db.prepare("SELECT k.id, k.topic, k.statement FROM ci_company_knowledge_items k JOIN ci_companies c ON c.id = k.company_id WHERE c.is_self = 1 AND k.removed_at IS NULL ORDER BY k.created_at DESC LIMIT 80").all<{ id: string; topic: string; statement: string }>().catch(() => ({ results: [] as Array<{ id: string; topic: string; statement: string }> }));
      const evidence = await db.prepare("SELECT e.id, e.title FROM ci_evidence e JOIN ci_sources s ON s.id = e.source_id WHERE e.company_id = ? AND s.source_type IN ('website','corporate_website','product_page') ORDER BY e.retrieved_at DESC LIMIT 40").bind(companyId).all<{ id: string; title: string }>().catch(() => ({ results: [] as Array<{ id: string; title: string }> }));
      return {
        ownFeatures: own.results.map((row) => ({ id: row.id, label: `${row.topic}: ${row.statement}`.slice(0, 160) })),
        vendorOfferings: evidence.results.map((row) => ({ id: row.id, label: row.title })),
        taxonomy: company ? [company.name] : [],
      };
    },
    now: () => new Date(), id: () => crypto.randomUUID(), hooks: docHooks(),
  }));
  return { loop, store, policy, captureSettings, acknowledgement, ledger, tools, availability: (provider: CaptureProvider) => provider };
}
