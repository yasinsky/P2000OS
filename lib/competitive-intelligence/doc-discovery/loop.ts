import type { AiReasoningRouter } from "../../ai-routing/router";
import {
  AccessPolicy,
  assertPolicyAcknowledged,
  captureWithLadder,
  type PolicyAcknowledgementStore,
} from "./access-policy";
import { resolveJobTransport, type CaptureSettingsStore, type CaptureToolRegistry, type CaptureTransport } from "./capture-transport";
import {
  DOC_LIMITS,
  DocDiscoveryError,
  hostOf,
  normalizeNodeUrl,
  relatedHostVerdict,
  type HypothesisOrigin,
  type HypothesisState,
  type PageOrigin,
  type StructureNode,
  type StructureSnapshot,
  type TransportUsed,
  type Verdict,
} from "./domain";
import {
  runHypothesisTask,
  runReadingTask,
  runVerdictTask,
  validateHypotheses,
  validateMapping,
  validateVerdict,
  type HypothesisDraft,
  type NamedRef,
  type RawMappingOutput,
  type ValidatedMapping,
  type ValidatedVerdict,
} from "./reasoning";
import {
  assessCompleteness,
  buildStructureNodes,
  diffSnapshots,
  pickDeterministicCandidates,
  scoreCandidates,
  type CandidateScore,
  type SnapshotDiff,
} from "./structure";

/**
 * The bounded hypothesis loop: seed -> map -> read -> mapping -> hypotheses -> approval ->
 * test -> review, plus refresh and the manual link feed. All I/O sits behind injected
 * dependencies so the whole flow runs without live calls.
 */

// --- Persistence contracts -----------------------------------------------------------

export interface HypothesisRecord {
  id: string;
  companyId: string;
  snapshotId: string | null;
  origin: HypothesisOrigin;
  statement: string;
  confirmIf: string;
  refuteIf: string;
  expectedStage: string | null;
  expectedReliability: string;
  expectedClaimType: number;
  mappingNodeIds: string[];
  state: HypothesisState;
  approval: { by: string; at: string } | null;
  review: { decision: "accept" | "reject"; reason: string | null; note: string | null; at: string; by: string } | null;
  operationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HypothesisPage {
  id: string;
  hypothesisId: string;
  nodeId: string | null;
  url: string;
  origin: PageOrigin;
  whySelected: string;
  approved: boolean;
  collectionStatus: "pending" | "collected" | "failed";
  safeErrorCode: string | null;
  manifestId: string | null;
  evidenceId: string | null;
  transport: TransportUsed | null;
}

export interface VerdictRecord {
  id: string;
  hypothesisId: string;
  verdict: Verdict;
  statedVerdict: string;
  confidence: number;
  confirmQuotes: ValidatedVerdict["confirmQuotes"];
  refuteQuotes: ValidatedVerdict["refuteQuotes"];
  rationale: string;
  rejections: ValidatedVerdict["rejections"];
  taskId: string | null;
  providerId: string | null;
  modelId: string | null;
  createdAt: string;
}

export interface OperationLedger {
  /** Throws SCAN_ALREADY_ACTIVE when an active operation exists for the key. */
  begin(input: { companyId: string; correlationKey: string; operationType: string; message: string; initiator: string }): Promise<string>;
  update(id: string, patch: { state: string; stage: string; message: string; completedUnits?: number; totalUnits?: number | null; safeErrorCode?: string | null; resultRoute?: string | null }): Promise<void>;
}

export interface DocDiscoveryStore {
  /** `usableOnly` skips blocked and insufficient maps (they neither hold the 24h window nor serve as the diff baseline). */
  latestSnapshot(companyId: string, rootUrl: string, usableOnly?: boolean): Promise<{ snapshot: StructureSnapshot; nodes: StructureNode[] } | null>;
  getSnapshot(snapshotId: string): Promise<{ snapshot: StructureSnapshot; nodes: StructureNode[] } | null>;
  saveSnapshot(snapshot: StructureSnapshot, nodes: StructureNode[]): Promise<void>;
  saveMapping(snapshotId: string, mapping: ValidatedMapping, meta: { taskId: string | null; providerId: string | null; modelId: string | null }): Promise<void>;
  declaredHosts(companyId: string): Promise<string[]>;
  declareHost(input: { companyId: string; host: string; note: string; by: string; at: string }): Promise<void>;
  saveHypothesis(hypothesis: HypothesisRecord, pages: HypothesisPage[]): Promise<void>;
  getHypothesis(id: string): Promise<{ hypothesis: HypothesisRecord; pages: HypothesisPage[] } | null>;
  updateHypothesis(id: string, patch: Partial<HypothesisRecord>): Promise<void>;
  addPages(pages: HypothesisPage[]): Promise<void>;
  updatePage(id: string, patch: Partial<HypothesisPage>): Promise<void>;
  removePages(ids: string[]): Promise<void>;
  evidenceTexts(evidenceIds: string[]): Promise<Map<string, { title: string; text: string }>>;
  saveVerdict(record: VerdictRecord): Promise<void>;
  openHypotheses(createdBefore: string): Promise<HypothesisRecord[]>;
}

export type PageCollector = (
  url: string,
  meta: { hypothesisId: string; whySelected: string; origin: PageOrigin; companyId: string; snapshotId: string | null },
) => Promise<{ evidenceId: string; manifestId: string; transport: TransportUsed }>;

export interface ReadingInputs { ownFeatures: NamedRef[]; vendorOfferings: NamedRef[]; taxonomy: string[] }

export interface DocDiscoveryDeps {
  store: DocDiscoveryStore;
  operations: OperationLedger;
  captureSettings: CaptureSettingsStore;
  captureTools: CaptureToolRegistry;
  policy: AccessPolicy;
  acknowledgement: PolicyAcknowledgementStore;
  /** Throws (ROBOTS_BLOCKED / ROBOTS_UNAVAILABLE) when the URL may not be fetched. Called before every provider call. */
  assertRobots: (url: string) => Promise<void>;
  collector: PageCollector;
  loadReadingInputs: (companyId: string) => Promise<ReadingInputs>;
  router?: AiReasoningRouter;
  now: () => Date;
  id: () => string;
  /** Hooks into the existing review/register machinery; absent hooks are skipped. */
  hooks?: {
    registerSource?: (input: { companyId: string; url: string; evidenceId: string; mode: "collect_once" | "monitored"; hypothesisId: string; whySelected: string; snapshotId: string | null; note: string | null }) => Promise<void>;
    /** Marks the collected evidence as reviewed ("assessed"); D7 processing with a product happens when a proposal is applied. */
    markEvidenceAssessed?: (evidenceIds: string[], at: string) => Promise<void>;
    proposeKnowledge?: (input: { companyId: string; hypothesis: HypothesisRecord; evidenceIds: string[]; limit: number }) => Promise<void>;
    /** Closes a rejected or refuted page set: collected sources are set to ignored. */
    closePages?: (input: { evidenceIds: string[]; hypothesisId: string; reason: string }) => Promise<void>;
    recordFeedback?: (input: { hypothesisId: string; decision: "accept" | "reject"; reason: string | null }) => Promise<void>;
    proposeTimelineCandidates?: (input: { companyId: string; removed: StructureNode[]; snapshotId: string }) => Promise<void>;
  };
}

// --- Results --------------------------------------------------------------------------

export interface SnapshotResult {
  operationId: string;
  snapshot: StructureSnapshot;
  nodes: StructureNode[];
  usable: boolean;
  manualFeedPrompt: { reason: string } | null;
  diff: SnapshotDiff | null;
}

export interface ReadResult {
  status: "hypotheses" | "deterministic" | "no_changes";
  mode: "ai" | "deterministic";
  hypotheses: Array<{ hypothesis: HypothesisRecord; pages: HypothesisPage[] }>;
  rejections: Array<{ code: string; detail: string }>;
  gaps: string[];
  unresolvedReason: string | null;
  mapping: ValidatedMapping | null;
}

const BLOCKING_CODES = new Set(["HOST_BLOCKED", "HOST_ACCESS_BLOCKED", "HOST_DO_NOT_SCAN", "HOST_DAILY_CEILING", "AUTHENTICATION_REQUIRED"]);
const errorCode = (error: unknown) => (error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "UNKNOWN");
const isBlocking = (error: unknown) => BLOCKING_CODES.has(errorCode(error)) || errorCode(error).startsWith("ROBOTS_");
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : "Unknown error");
const isClosed = (state: string) => state === "accepted" || state === "rejected" || state === "expired";

export class DocDiscoveryLoop {
  constructor(private readonly deps: DocDiscoveryDeps) {}

  private get now() { return this.deps.now().toISOString(); }

  // --- Boundary checks ----------------------------------------------------------------

  private async assertRelated(companyId: string, companyDomain: string, url: string) {
    const declared = await this.deps.store.declaredHosts(companyId);
    const verdict = relatedHostVerdict(hostOf(url), { companyDomain, declaredHosts: declared });
    if (!verdict.related) {
      throw new DocDiscoveryError(
        `${hostOf(url)} is on a different registrable domain than the company. A reviewer must declare it as belonging to the company first.`,
        "HOST_NOT_DECLARED",
        422,
      );
    }
  }

  async declareHost(input: { companyId: string; host: string; note: string; by: string }) {
    if (!input.note.trim()) throw new DocDiscoveryError("A note is required to declare a host.", "DECLARATION_NOTE_REQUIRED");
    await this.deps.store.declareHost({ ...input, host: input.host.trim().toLowerCase(), at: this.now });
  }

  // --- Seed and map -------------------------------------------------------------------

  async startSnapshot(input: {
    companyId: string; companyDomain: string; rootUrl: string; sourceId?: string | null;
    initiator: string; force?: boolean;
  }): Promise<SnapshotResult> {
    await assertPolicyAcknowledged(this.deps.acknowledgement);
    const rootUrl = normalizeNodeUrl(input.rootUrl);
    await this.assertRelated(input.companyId, input.companyDomain, rootUrl);

    const previous = await this.deps.store.latestSnapshot(input.companyId, rootUrl, true);
    if (previous && !input.force && this.deps.now().getTime() - Date.parse(previous.snapshot.createdAt) < DOC_LIMITS.snapshotIntervalMs) {
      throw new DocDiscoveryError("A snapshot of this root was taken in the last 24 hours. Force a new one to override.", "SNAPSHOT_TOO_RECENT", 409);
    }
    const operationId = await this.deps.operations.begin({
      companyId: input.companyId, correlationKey: `doc-discovery:${input.companyId}:${rootUrl}`,
      operationType: "doc_discovery", message: "Mapping the documentation structure.", initiator: input.initiator,
    });
    // The transport is fixed here for the whole job; changing the toggle later never alters it.
    let transport: CaptureTransport;
    try {
      transport = await resolveJobTransport(this.deps.captureSettings, this.deps.captureTools);
    } catch (error) {
      await this.deps.operations.update(operationId, { state: "failed", stage: "mapping", message: errorMessage(error), safeErrorCode: errorCode(error) });
      throw error;
    }

    const host = hostOf(rootUrl);
    let mapped: Awaited<ReturnType<CaptureTransport["mapStructure"]>> | null = null;
    let blockedReason: string | null = null;
    try {
      const { result } = await captureWithLadder({
        host, policy: this.deps.policy, assertRobots: () => this.deps.assertRobots(rootUrl),
        attempt: (level) => transport.mapStructure(rootUrl, { level, limit: DOC_LIMITS.maxNodes + 1 }),
      });
      mapped = result;
    } catch (error) {
      if (!isBlocking(error)) {
        await this.deps.operations.update(operationId, { state: "failed", stage: "mapping", message: errorMessage(error), safeErrorCode: errorCode(error) });
        throw error;
      }
      blockedReason = errorMessage(error);
    }

    const snapshotId = this.deps.id();
    const declared = await this.deps.store.declaredHosts(input.companyId);
    const built = mapped
      ? buildStructureNodes({ snapshotId, rootUrl, entries: mapped.entries, related: { companyDomain: input.companyDomain, declaredHosts: declared }, id: this.deps.id })
      : { nodes: [], droppedOffDomain: [], droppedInvalid: [], droppedDepth: 0, truncated: false, untitledCount: 0, entryCount: 0 };
    const verdict = assessCompleteness(built, { blocked: blockedReason ?? undefined });
    const snapshot: StructureSnapshot = {
      id: snapshotId, companyId: input.companyId, rootUrl, sourceId: input.sourceId ?? null,
      transport: mapped?.transport ?? transport.provider, structureSource: mapped?.structureSource ?? "navigation",
      nodeCount: built.nodes.length, completeness: verdict.completeness, completenessReason: verdict.reason,
      parentSnapshotId: previous?.snapshot.id ?? null, operationId,
      droppedCount: built.droppedOffDomain.length + built.droppedDepth + built.droppedInvalid.length,
      createdAt: this.now,
    };
    await this.deps.store.saveSnapshot(snapshot, built.nodes);

    const usable = verdict.completeness === "complete" || verdict.completeness === "truncated";
    const diff = usable && previous ? diffSnapshots(previous.nodes, built.nodes) : null;
    await this.deps.operations.update(operationId, usable
      ? { state: "awaiting_review", stage: "mapped", message: `Mapped ${built.nodes.length} pages (${verdict.completeness}).`, completedUnits: built.nodes.length }
      : {
        state: verdict.completeness === "blocked" ? "blocked" : "awaiting_review", stage: "mapped",
        message: `Mapping returned nothing valid: ${verdict.reason}`,
        safeErrorCode: verdict.completeness === "blocked" ? "MAP_BLOCKED" : "MAP_INSUFFICIENT",
      });
    return { operationId, snapshot, nodes: built.nodes, usable, manualFeedPrompt: usable ? null : { reason: verdict.reason }, diff };
  }

  // --- Read, map, hypothesise ------------------------------------------------------------

  async read(snapshotId: string, options: { onlyNodeIds?: string[]; mode?: "full" | "diff"; operationId?: string } = {}): Promise<ReadResult> {
    const loaded = await this.deps.store.getSnapshot(snapshotId);
    if (!loaded) throw new DocDiscoveryError("Snapshot not found.", "SNAPSHOT_NOT_FOUND", 404);
    const { snapshot } = loaded;
    if (snapshot.completeness === "insufficient" || snapshot.completeness === "blocked") {
      throw new DocDiscoveryError("The map is not valid; feed links manually instead of reading it.", "MAP_NOT_USABLE", 409);
    }
    const only = options.onlyNodeIds ? new Set(options.onlyNodeIds) : null;
    const nodes = only ? loaded.nodes.filter((node) => only.has(node.id) || node.depth === 0) : loaded.nodes;
    const inputs = await this.deps.loadReadingInputs(snapshot.companyId);
    const scores = scoreCandidates(nodes, { taxonomyTerms: [...inputs.taxonomy, ...inputs.ownFeatures.map((feature) => feature.label)], now: this.deps.now() });
    const operationId = options.operationId ?? snapshot.operationId ?? this.deps.id();
    const gaps: string[] = [];
    if (!inputs.ownFeatures.length) gaps.push("own_company_profile_missing");
    if (!inputs.vendorOfferings.length) gaps.push("vendor_product_pages_missing");

    const reading = await runReadingTask({
      router: this.deps.router, taskId: this.deps.id(), operationId,
      context: { company: { id: snapshot.companyId, name: snapshot.companyId }, nodes, ...inputs },
      mode: options.mode,
    });
    if (reading.status === "unresolved") return this.deterministicResult(snapshot, nodes, scores, operationId, reading.reason, gaps, null);

    const mapping = validateMapping(reading.output as RawMappingOutput, { nodes, ownFeatures: inputs.ownFeatures, vendorOfferings: inputs.vendorOfferings });
    await this.deps.store.saveMapping(snapshot.id, mapping, { taskId: reading.taskId, providerId: reading.providerId, modelId: reading.modelId });
    const proposed = await runHypothesisTask({ router: this.deps.router, taskId: this.deps.id(), operationId, companyId: snapshot.companyId, mapping, nodes, scores });
    if (proposed.status === "unresolved") return this.deterministicResult(snapshot, nodes, scores, operationId, proposed.reason, [...gaps, ...mapping.gaps], mapping);

    const validated = validateHypotheses(proposed.output, { nodes, scores });
    const scoreByNode = new Map(scores.map((score) => [score.nodeId, score]));
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const out: ReadResult["hypotheses"] = [];
    for (const draft of validated.hypotheses) {
      const pages = draft.candidateNodeIds.map((nodeId) => this.pageFor(nodeById.get(nodeId)!, scoreByNode.get(nodeId), `Hypothesis: ${draft.statement}`, "hypothesis"));
      out.push(await this.persistHypothesis(snapshot.companyId, snapshot.id, operationId, "ai", draft, pages));
    }
    await this.deps.operations.update(operationId, { state: "awaiting_review", stage: "hypotheses", message: `${out.length} hypotheses await approval.`, completedUnits: out.length });
    return { status: "hypotheses", mode: "ai", hypotheses: out, rejections: [...mapping.rejections, ...validated.rejections], gaps: [...gaps, ...mapping.gaps], unresolvedReason: null, mapping };
  }

  private pageFor(node: StructureNode, score: CandidateScore | undefined, why: string, origin: PageOrigin): HypothesisPage {
    return {
      id: this.deps.id(), hypothesisId: "", nodeId: node.id, url: node.normalizedUrl, origin,
      whySelected: `${why} (${node.title}${score ? `; score ${score.score}` : ""})`, approved: false, collectionStatus: "pending",
      safeErrorCode: null, manifestId: null, evidenceId: null, transport: null,
    };
  }

  private async persistHypothesis(
    companyId: string, snapshotId: string | null, operationId: string | null, origin: HypothesisOrigin,
    draft: Partial<HypothesisDraft> & { statement: string }, pages: HypothesisPage[],
  ) {
    const now = this.now;
    const hypothesis: HypothesisRecord = {
      id: this.deps.id(), companyId, snapshotId, origin, statement: draft.statement,
      confirmIf: draft.confirmIf ?? "", refuteIf: draft.refuteIf ?? "", expectedStage: draft.expectedStage ?? null,
      expectedReliability: draft.expectedReliability ?? "C", expectedClaimType: draft.expectedClaimType ?? 1,
      mappingNodeIds: draft.mappingNodeIds ?? [], state: "proposed", approval: null, review: null, operationId, createdAt: now, updatedAt: now,
    };
    const bound = pages.map((page) => ({ ...page, hypothesisId: hypothesis.id }));
    await this.deps.store.saveHypothesis(hypothesis, bound);
    return { hypothesis, pages: bound };
  }

  /** No eligible model: deterministic scoring and keyword overlap only, labelled as such; no hypotheses are invented. */
  private async deterministicResult(snapshot: StructureSnapshot, nodes: StructureNode[], scores: CandidateScore[], operationId: string, reason: string, gaps: string[], mapping: ValidatedMapping | null): Promise<ReadResult> {
    const picked = pickDeterministicCandidates(scores);
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const pages = picked.map((score) => this.pageFor(nodeById.get(score.nodeId)!, score, "Deterministic candidate", "hypothesis"));
    const stored = picked.length
      ? [await this.persistHypothesis(snapshot.companyId, snapshot.id, operationId, "deterministic", { statement: "Deterministically scored candidate pages (no AI model was available)." }, pages)]
      : [];
    await this.deps.operations.update(operationId, { state: "awaiting_review", stage: "candidates", message: `Deterministic candidates only: ${picked.length} pages for manual approval.`, completedUnits: picked.length });
    return { status: "deterministic", mode: "deterministic", hypotheses: stored, rejections: [], gaps, unresolvedReason: reason, mapping };
  }

  /** Chains map and read for the default one-iteration loop. */
  async run(input: Parameters<DocDiscoveryLoop["startSnapshot"]>[0]): Promise<{ snapshot: SnapshotResult; read: ReadResult | null }> {
    const snapshot = await this.startSnapshot(input);
    if (!snapshot.usable) return { snapshot, read: null };
    return { snapshot, read: await this.read(snapshot.snapshot.id, { operationId: snapshot.operationId }) };
  }

  // --- Manual feed --------------------------------------------------------------------

  async addManualLinks(input: {
    companyId: string; companyDomain: string; links: Array<{ url: string; note?: string | null }>;
    mode: "single_page" | "structure_root"; hypothesisId?: string; initiator: string;
  }) {
    if (!input.links.length) throw new DocDiscoveryError("Add at least one link.", "NO_LINKS");
    if (input.links.length > DOC_LIMITS.maxManualLinks) throw new DocDiscoveryError(`At most ${DOC_LIMITS.maxManualLinks} links can be added at once.`, "TOO_MANY_LINKS");
    const accepted: Array<{ url: string; note: string | null }> = [];
    const failed: Array<{ url: string; code: string; reason: string }> = [];
    for (const link of input.links) {
      try {
        const url = normalizeNodeUrl(link.url);
        await this.assertRelated(input.companyId, input.companyDomain, url);
        await this.deps.assertRobots(url);
        if (!accepted.some((item) => item.url === url)) accepted.push({ url, note: link.note?.trim() || null });
      } catch (error) {
        failed.push({ url: link.url, code: errorCode(error), reason: errorMessage(error) });
      }
    }
    if (input.mode === "structure_root") {
      const snapshots: SnapshotResult[] = [];
      for (const link of accepted) {
        try { snapshots.push(await this.startSnapshot({ companyId: input.companyId, companyDomain: input.companyDomain, rootUrl: link.url, initiator: input.initiator })); }
        catch (error) { failed.push({ url: link.url, code: errorCode(error), reason: errorMessage(error) }); }
      }
      return { accepted: accepted.map((item) => item.url), failed, snapshots, hypothesis: null };
    }
    if (!accepted.length) return { accepted: [], failed, snapshots: [] as SnapshotResult[], hypothesis: null };
    const pages = accepted.map<HypothesisPage>((link) => ({
      id: this.deps.id(), hypothesisId: input.hypothesisId ?? "", nodeId: null, url: link.url, origin: "manual",
      whySelected: link.note ?? "Added manually by the PMM.", approved: false, collectionStatus: "pending",
      safeErrorCode: null, manifestId: null, evidenceId: null, transport: null,
    }));
    if (input.hypothesisId) {
      const existing = await this.deps.store.getHypothesis(input.hypothesisId);
      if (!existing) throw new DocDiscoveryError("Hypothesis not found.", "HYPOTHESIS_NOT_FOUND", 404);
      if (existing.hypothesis.state !== "proposed") throw new DocDiscoveryError("Pages can only be added before approval.", "HYPOTHESIS_LOCKED", 409);
      await this.deps.store.addPages(pages);
      return { accepted: accepted.map((item) => item.url), failed, snapshots: [] as SnapshotResult[], hypothesis: { hypothesis: existing.hypothesis, pages } };
    }
    const stored = await this.persistHypothesis(input.companyId, null, null, "manual", { statement: `Manually added pages: ${accepted[0].note ?? accepted[0].url}` }, pages);
    return { accepted: accepted.map((item) => item.url), failed, snapshots: [] as SnapshotResult[], hypothesis: stored };
  }

  // --- Approval, collection, test --------------------------------------------------------

  async approve(input: { hypothesisId: string; by: string; removePageIds?: string[] }) {
    const loaded = await this.deps.store.getHypothesis(input.hypothesisId);
    if (!loaded) throw new DocDiscoveryError("Hypothesis not found.", "HYPOTHESIS_NOT_FOUND", 404);
    if (loaded.hypothesis.state !== "proposed") throw new DocDiscoveryError("Only proposed hypotheses can be approved.", "HYPOTHESIS_LOCKED", 409);
    const removed = new Set(input.removePageIds ?? []);
    const remaining = loaded.pages.filter((page) => !removed.has(page.id));
    if (!remaining.length) throw new DocDiscoveryError("Approve at least one page.", "NO_PAGES_APPROVED");
    if (remaining.length > DOC_LIMITS.maxCandidatesPerLoop) throw new DocDiscoveryError(`At most ${DOC_LIMITS.maxCandidatesPerLoop} pages per approval.`, "TOO_MANY_PAGES");
    if (removed.size) await this.deps.store.removePages([...removed]);
    for (const page of remaining) await this.deps.store.updatePage(page.id, { approved: true });
    await this.deps.store.updateHypothesis(loaded.hypothesis.id, { state: "approved", approval: { by: input.by, at: this.now }, updatedAt: this.now });
    return { approvedPages: remaining.length };
  }

  async collect(hypothesisId: string) {
    const loaded = await this.deps.store.getHypothesis(hypothesisId);
    if (!loaded) throw new DocDiscoveryError("Hypothesis not found.", "HYPOTHESIS_NOT_FOUND", 404);
    // Nothing is collected before explicit approval.
    if (loaded.hypothesis.state !== "approved") throw new DocDiscoveryError("Approve the pages before they are collected.", "APPROVAL_REQUIRED", 409);
    const pages = loaded.pages.filter((page) => page.approved && page.collectionStatus !== "collected");
    const results: Array<{ pageId: string; ok: boolean; code?: string }> = [];
    for (let index = 0; index < pages.length; index += DOC_LIMITS.maxConcurrent) {
      await Promise.all(pages.slice(index, index + DOC_LIMITS.maxConcurrent).map(async (page) => {
        try {
          const collected = await this.deps.collector(page.url, { hypothesisId, whySelected: page.whySelected, origin: page.origin, companyId: loaded.hypothesis.companyId, snapshotId: loaded.hypothesis.snapshotId });
          await this.deps.store.updatePage(page.id, { collectionStatus: "collected", evidenceId: collected.evidenceId, manifestId: collected.manifestId, transport: collected.transport, safeErrorCode: null });
          results.push({ pageId: page.id, ok: true });
        } catch (error) {
          await this.deps.store.updatePage(page.id, { collectionStatus: "failed", safeErrorCode: errorCode(error) });
          results.push({ pageId: page.id, ok: false, code: errorCode(error) });
        }
      }));
    }
    const collected = results.filter((item) => item.ok).length + loaded.pages.filter((page) => page.collectionStatus === "collected").length;
    if (collected > 0) await this.deps.store.updateHypothesis(hypothesisId, { state: "testing", updatedAt: this.now });
    return { results, collected };
  }

  async test(hypothesisId: string) {
    const loaded = await this.deps.store.getHypothesis(hypothesisId);
    if (!loaded) throw new DocDiscoveryError("Hypothesis not found.", "HYPOTHESIS_NOT_FOUND", 404);
    const { hypothesis } = loaded;
    if (hypothesis.state !== "testing") throw new DocDiscoveryError("Collect the approved pages before testing.", "NOT_READY_TO_TEST", 409);
    if (!hypothesis.confirmIf || !hypothesis.refuteIf) throw new DocDiscoveryError("This candidate set has no falsifiable claim to test; review it manually.", "NOT_FALSIFIABLE", 409);
    const evidenceIds = loaded.pages.filter((page) => page.approved && page.evidenceId).map((page) => page.evidenceId!);
    const texts = await this.deps.store.evidenceTexts(evidenceIds);
    // The verdict can only cite pages in the approved set.
    const approvedTexts = new Map([...texts].filter(([id]) => evidenceIds.includes(id)).map(([id, value]) => [id, value.text]));
    const result = await runVerdictTask({
      router: this.deps.router, taskId: this.deps.id(), operationId: hypothesis.operationId ?? hypothesis.id, companyId: hypothesis.companyId,
      hypothesis, pages: [...texts].filter(([id]) => evidenceIds.includes(id)).map(([evidenceId, value]) => ({ evidenceId, title: value.title, text: value.text })),
    });
    if (result.status === "unresolved") return { status: "unresolved" as const, reason: result.reason, safeErrorCode: result.safeErrorCode };
    const validated = validateVerdict(result.output, approvedTexts);
    const record: VerdictRecord = {
      id: this.deps.id(), hypothesisId, verdict: validated.verdict, statedVerdict: validated.statedVerdict, confidence: validated.confidence,
      confirmQuotes: validated.confirmQuotes, refuteQuotes: validated.refuteQuotes, rationale: validated.rationale, rejections: validated.rejections,
      taskId: result.taskId, providerId: result.providerId, modelId: result.modelId, createdAt: this.now,
    };
    await this.deps.store.saveVerdict(record);
    // weak and refuted results are retained: they record that the assumption was tested.
    await this.deps.store.updateHypothesis(hypothesisId, { state: validated.verdict, updatedAt: this.now });
    return { status: "tested" as const, verdict: record };
  }

  // --- Review and register -----------------------------------------------------------------

  async review(input: {
    hypothesisId: string; decision: "accept" | "reject" | "edit"; by: string; reason?: string | null; note?: string | null;
    mode?: "collect_once" | "monitored"; statement?: string;
  }) {
    const loaded = await this.deps.store.getHypothesis(input.hypothesisId);
    if (!loaded) throw new DocDiscoveryError("Hypothesis not found.", "HYPOTHESIS_NOT_FOUND", 404);
    const { hypothesis, pages } = loaded;
    if (isClosed(hypothesis.state)) throw new DocDiscoveryError("This hypothesis is already closed.", "HYPOTHESIS_CLOSED", 409);
    if (input.decision === "edit") {
      if (!input.statement?.trim()) throw new DocDiscoveryError("Provide the edited statement.", "EDIT_EMPTY");
      await this.deps.store.updateHypothesis(hypothesis.id, { statement: input.statement.trim().slice(0, 400), updatedAt: this.now });
      return { state: hypothesis.state, registered: 0 };
    }
    if (input.decision === "reject") {
      if (!input.reason?.trim()) throw new DocDiscoveryError("A reason is required to reject.", "REASON_REQUIRED");
      await this.deps.store.updateHypothesis(hypothesis.id, { state: "rejected", review: { decision: "reject", reason: input.reason.trim(), note: input.note ?? null, at: this.now, by: input.by }, updatedAt: this.now });
      await this.deps.hooks?.closePages?.({ evidenceIds: pages.filter((page) => page.evidenceId).map((page) => page.evidenceId!), hypothesisId: hypothesis.id, reason: input.reason.trim() });
      await this.deps.hooks?.recordFeedback?.({ hypothesisId: hypothesis.id, decision: "reject", reason: input.reason.trim() });
      return { state: "rejected" as const, registered: 0 };
    }
    // A refuted hypothesis is retained but never creates register entries or knowledge candidates.
    if (hypothesis.state === "refuted") throw new DocDiscoveryError("A refuted hypothesis cannot be accepted; reject it to close it.", "REFUTED_NOT_ACCEPTABLE", 409);
    if (!["strong", "weak", "inconclusive"].includes(hypothesis.state)) throw new DocDiscoveryError("Test the hypothesis before accepting it.", "NOT_TESTED", 409);
    const collected = pages.filter((page) => page.approved && page.evidenceId);
    if (!collected.length) throw new DocDiscoveryError("No collected pages to register.", "NOTHING_COLLECTED", 409);
    const mode = input.mode ?? "collect_once";
    for (const page of collected) {
      await this.deps.hooks?.registerSource?.({ companyId: hypothesis.companyId, url: page.url, evidenceId: page.evidenceId!, mode, hypothesisId: hypothesis.id, whySelected: page.whySelected, snapshotId: hypothesis.snapshotId, note: input.note ?? null });
    }
    await this.deps.hooks?.markEvidenceAssessed?.(collected.map((page) => page.evidenceId!), this.now);
    await this.deps.hooks?.proposeKnowledge?.({ companyId: hypothesis.companyId, hypothesis, evidenceIds: collected.map((page) => page.evidenceId!), limit: DOC_LIMITS.maxKnowledgeCandidates });
    await this.deps.store.updateHypothesis(hypothesis.id, { state: "accepted", review: { decision: "accept", reason: null, note: input.note ?? null, at: this.now, by: input.by }, updatedAt: this.now });
    await this.deps.hooks?.recordFeedback?.({ hypothesisId: hypothesis.id, decision: "accept", reason: null });
    return { state: "accepted" as const, registered: collected.length };
  }

  /** Unreviewed hypotheses expire after 30 days and stay visible. */
  async expireStale() {
    const cutoff = new Date(this.deps.now().getTime() - DOC_LIMITS.hypothesisExpiryMs).toISOString();
    const open = (await this.deps.store.openHypotheses(cutoff)).filter((item) => !isClosed(item.state));
    for (const hypothesis of open) await this.deps.store.updateHypothesis(hypothesis.id, { state: "expired", updatedAt: this.now });
    return { expired: open.length };
  }

  // --- Refresh ------------------------------------------------------------------------------

  /** New snapshot, diff against the previous one; an empty diff makes no AI call and collects nothing. */
  async refresh(input: { companyId: string; companyDomain: string; rootUrl: string; initiator: string }) {
    const result = await this.startSnapshot({ ...input, force: true });
    if (!result.usable || !result.diff) return { snapshot: result, read: null as ReadResult | null };
    if (result.diff.isEmpty) {
      await this.deps.operations.update(result.operationId, { state: "succeeded", stage: "refreshed", message: "No structural changes since the previous snapshot." });
      return { snapshot: result, read: { status: "no_changes", mode: "ai", hypotheses: [], rejections: [], gaps: [], unresolvedReason: null, mapping: null } as ReadResult };
    }
    // Vanished branches are a possible deprecation signal: proposed for review, never written as events.
    if (result.diff.removed.length) {
      await this.deps.hooks?.proposeTimelineCandidates?.({ companyId: input.companyId, removed: result.diff.removed, snapshotId: result.snapshot.id });
    }
    const changedIds = [...result.diff.added, ...result.diff.retitled.map((item) => item.node), ...result.diff.moved.map((item) => item.node)].map((node) => node.id);
    if (!changedIds.length) {
      await this.deps.operations.update(result.operationId, { state: "succeeded", stage: "refreshed", message: "Only removals were detected; flagged for review." });
      return { snapshot: result, read: null as ReadResult | null };
    }
    return { snapshot: result, read: await this.read(result.snapshot.id, { onlyNodeIds: changedIds, mode: "diff", operationId: result.operationId }) };
  }
}
