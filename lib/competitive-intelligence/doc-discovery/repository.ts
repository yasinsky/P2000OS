import type { HostLedger, HostState, PolicyAcknowledgementStore } from "./access-policy";
import { freshHostState } from "./access-policy";
import type { CaptureSettingsStore } from "./capture-transport";
import type { CaptureProvider, StructureNode, StructureSnapshot } from "./domain";
import type { DocDiscoveryStore, HypothesisPage, HypothesisRecord, VerdictRecord } from "./loop";
import { DOC_MAPPING_SCHEMA_VERSION } from "./domain";
import type { ValidatedMapping } from "./reasoning";

/** D1 persistence for documentation discovery (migration 0037). ci_evidence is never written here. */

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : null);
const num = (value: unknown) => Number(value ?? 0) || 0;
const json = <T>(value: unknown, fallback: T): T => {
  try { return typeof value === "string" ? (JSON.parse(value) as T) : fallback; } catch { return fallback; }
};

const snapshotFrom = (row: Row): StructureSnapshot => ({
  id: String(row.id), companyId: String(row.company_id), rootUrl: String(row.root_url), sourceId: text(row.source_id),
  transport: row.transport as StructureSnapshot["transport"], structureSource: row.structure_source as StructureSnapshot["structureSource"],
  nodeCount: num(row.node_count), completeness: row.completeness as StructureSnapshot["completeness"],
  completenessReason: String(row.completeness_reason ?? ""), parentSnapshotId: text(row.parent_snapshot_id),
  operationId: text(row.operation_id), droppedCount: num(row.dropped_count), createdAt: String(row.created_at),
});

const nodeFrom = (row: Row): StructureNode => ({
  id: String(row.id), snapshotId: String(row.snapshot_id), normalizedUrl: String(row.normalized_url), title: String(row.title),
  parentNodeId: text(row.parent_node_id), depth: num(row.depth) as StructureNode["depth"], kind: row.kind as StructureNode["kind"],
  snippet: String(row.snippet ?? ""), lastModified: text(row.last_modified), navPath: String(row.nav_path ?? ""),
});

const hypothesisFrom = (row: Row): HypothesisRecord => ({
  id: String(row.id), companyId: String(row.company_id), snapshotId: text(row.snapshot_id), origin: row.origin as HypothesisRecord["origin"],
  statement: String(row.statement), confirmIf: String(row.confirm_if ?? ""), refuteIf: String(row.refute_if ?? ""),
  expectedStage: text(row.expected_stage), expectedReliability: String(row.expected_reliability ?? "C"), expectedClaimType: num(row.expected_claim_type) || 1,
  mappingNodeIds: json<string[]>(row.mapping_node_ids_json, []), state: row.state as HypothesisRecord["state"],
  approval: json(row.approval_json, null), review: json(row.review_json, null), operationId: text(row.operation_id),
  createdAt: String(row.created_at), updatedAt: String(row.updated_at),
});

const pageFrom = (row: Row): HypothesisPage => ({
  id: String(row.id), hypothesisId: String(row.hypothesis_id), nodeId: text(row.node_id), url: String(row.url), origin: row.origin as HypothesisPage["origin"],
  whySelected: String(row.why_selected), approved: num(row.approved) === 1, collectionStatus: row.collection_status as HypothesisPage["collectionStatus"],
  safeErrorCode: text(row.safe_error_code), manifestId: text(row.manifest_id), evidenceId: text(row.evidence_id), transport: text(row.transport) as HypothesisPage["transport"],
});

const chunk = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

export class D1DocDiscoveryStore implements DocDiscoveryStore {
  constructor(private readonly db: D1Database) {}

  async latestSnapshot(companyId: string, rootUrl: string, usableOnly = false) {
    const row = await this.db.prepare(`SELECT * FROM ci_structure_snapshots WHERE company_id = ? AND root_url = ?${usableOnly ? " AND completeness IN ('complete','truncated')" : ""} ORDER BY created_at DESC LIMIT 1`).bind(companyId, rootUrl).first<Row>();
    return row ? this.withNodes(snapshotFrom(row)) : null;
  }

  async getSnapshot(snapshotId: string) {
    const row = await this.db.prepare("SELECT * FROM ci_structure_snapshots WHERE id = ?").bind(snapshotId).first<Row>();
    return row ? this.withNodes(snapshotFrom(row)) : null;
  }

  private async withNodes(snapshot: StructureSnapshot) {
    const { results } = await this.db.prepare("SELECT * FROM ci_structure_nodes WHERE snapshot_id = ? ORDER BY depth, normalized_url").bind(snapshot.id).all<Row>();
    return { snapshot, nodes: results.map(nodeFrom) };
  }

  async saveSnapshot(snapshot: StructureSnapshot, nodes: StructureNode[]) {
    await this.db.prepare(
      "INSERT INTO ci_structure_snapshots (id, company_id, source_id, root_url, transport, structure_source, node_count, dropped_count, completeness, completeness_reason, parent_snapshot_id, operation_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(snapshot.id, snapshot.companyId, snapshot.sourceId, snapshot.rootUrl, snapshot.transport, snapshot.structureSource, snapshot.nodeCount, snapshot.droppedCount, snapshot.completeness, snapshot.completenessReason, snapshot.parentSnapshotId, snapshot.operationId, snapshot.createdAt).run();
    // Parents are inserted before children (depth order) so the self-referencing ids resolve in one pass.
    const ordered = [...nodes].sort((a, b) => a.depth - b.depth);
    for (const group of chunk(ordered, 50)) {
      await this.db.batch(group.map((node) => this.db.prepare(
        "INSERT INTO ci_structure_nodes (id, snapshot_id, normalized_url, title, parent_node_id, depth, kind, snippet, last_modified, nav_path) VALUES (?,?,?,?,?,?,?,?,?,?)",
      ).bind(node.id, node.snapshotId, node.normalizedUrl, node.title, node.parentNodeId, node.depth, node.kind, node.snippet, node.lastModified, node.navPath)));
    }
  }

  async saveMapping(snapshotId: string, mapping: ValidatedMapping, meta: { taskId: string | null; providerId: string | null; modelId: string | null }) {
    const now = new Date().toISOString();
    const insert = (row: { nodeId?: string | null; branchKey?: string | null; kind: string; mappedKind?: string | null; mappedId?: string | null; confidence?: number | null; reason?: string; payload?: unknown }, id: string) =>
      this.db.prepare("INSERT INTO ci_node_mappings (id, snapshot_id, node_id, branch_key, row_kind, mapped_to_kind, mapped_to_id, confidence, reason, payload_json, task_id, provider_id, model_id, schema_version, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id, snapshotId, row.nodeId ?? null, row.branchKey ?? null, row.kind, row.mappedKind ?? null, row.mappedId ?? null, row.confidence ?? null, row.reason ?? "", JSON.stringify(row.payload ?? {}), meta.taskId, meta.providerId, meta.modelId, DOC_MAPPING_SCHEMA_VERSION, now);
    const rows = [
      ...mapping.mappings.map((m) => ({ nodeId: m.nodeId, kind: "mapping", mappedKind: m.mappedToKind, mappedId: m.mappedToId, confidence: m.confidence, reason: m.reason })),
      ...mapping.taxonomy.map((t) => ({ nodeId: t.branchNodeId, kind: "taxonomy", reason: t.label, payload: t })),
      ...mapping.documentedNotMarketed.map((g) => ({ nodeId: g.branchNodeId, kind: "documented_not_marketed", reason: g.reason })),
      ...mapping.marketedNotDocumented.map((g) => ({ branchKey: g.offeringId, kind: "marketed_not_documented", reason: g.reason })),
      ...mapping.unmappedNodeIds.map((id) => ({ nodeId: id, kind: "unmapped" })),
      { kind: "coverage", reason: mapping.coverage, payload: { gaps: mapping.gaps } },
    ];
    for (const group of chunk(rows, 50)) await this.db.batch(group.map((row) => insert(row, crypto.randomUUID())));
  }

  /** Read model for the Documentation tab: recent snapshots, hypotheses with pages and latest verdict, gap lists. */
  async listForCompany(companyId: string) {
    const snapshots = (await this.db.prepare("SELECT * FROM ci_structure_snapshots WHERE company_id = ? ORDER BY created_at DESC LIMIT 5").bind(companyId).all<Row>()).results.map(snapshotFrom);
    const hypothesisRows = (await this.db.prepare("SELECT * FROM ci_hypotheses WHERE company_id = ? ORDER BY created_at DESC LIMIT 60").bind(companyId).all<Row>()).results;
    const hypotheses = [];
    for (const row of hypothesisRows) {
      const hypothesis = hypothesisFrom(row);
      const pages = (await this.db.prepare("SELECT * FROM ci_hypothesis_pages WHERE hypothesis_id = ? ORDER BY rowid").bind(hypothesis.id).all<Row>()).results.map(pageFrom);
      const verdictRow = await this.db.prepare("SELECT * FROM ci_hypothesis_verdicts WHERE hypothesis_id = ? ORDER BY created_at DESC LIMIT 1").bind(hypothesis.id).first<Row>();
      hypotheses.push({
        hypothesis, pages,
        verdict: verdictRow ? {
          verdict: String(verdictRow.verdict), statedVerdict: String(verdictRow.stated_verdict), confidence: num(verdictRow.confidence),
          quotes: json<{ confirm: unknown[]; refute: unknown[] }>(verdictRow.quotes_json, { confirm: [], refute: [] }), rationale: String(verdictRow.rationale ?? ""),
          rejections: json<unknown[]>(verdictRow.rejections_json, []),
        } : null,
      });
    }
    const latestUsable = snapshots.find((snapshot) => snapshot.completeness === "complete" || snapshot.completeness === "truncated");
    const gapRows = latestUsable
      ? (await this.db.prepare("SELECT m.row_kind, m.reason, m.branch_key, n.title FROM ci_node_mappings m LEFT JOIN ci_structure_nodes n ON n.id = m.node_id WHERE m.snapshot_id = ? AND m.row_kind IN ('documented_not_marketed','marketed_not_documented','unmapped','coverage') LIMIT 400").bind(latestUsable.id).all<Row>()).results
      : [];
    const gaps = {
      coverage: gapRows.find((row) => row.row_kind === "coverage")?.reason ?? null,
      documentedNotMarketed: gapRows.filter((row) => row.row_kind === "documented_not_marketed").map((row) => ({ title: String(row.title ?? ""), reason: String(row.reason ?? "") })),
      marketedNotDocumented: gapRows.filter((row) => row.row_kind === "marketed_not_documented").map((row) => ({ offeringId: String(row.branch_key ?? ""), reason: String(row.reason ?? "") })),
      unmappedCount: gapRows.filter((row) => row.row_kind === "unmapped").length,
    };
    return { snapshots, hypotheses, gaps };
  }

  async declaredHosts(companyId: string) {
    const { results } = await this.db.prepare("SELECT host FROM ci_declared_hosts WHERE company_id = ?").bind(companyId).all<Row>();
    return results.map((row) => String(row.host));
  }

  async declareHost(input: { companyId: string; host: string; note: string; by: string; at: string }) {
    await this.db.prepare("INSERT INTO ci_declared_hosts (company_id, host, note, declared_by, declared_at) VALUES (?,?,?,?,?) ON CONFLICT(company_id, host) DO UPDATE SET note = excluded.note, declared_by = excluded.declared_by, declared_at = excluded.declared_at")
      .bind(input.companyId, input.host, input.note, input.by, input.at).run();
  }

  async saveHypothesis(h: HypothesisRecord, pages: HypothesisPage[]) {
    const statements = [
      this.db.prepare("INSERT INTO ci_hypotheses (id, company_id, snapshot_id, operation_id, origin, statement, confirm_if, refute_if, expected_stage, expected_reliability, expected_claim_type, mapping_node_ids_json, state, approval_json, review_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(h.id, h.companyId, h.snapshotId, h.operationId, h.origin, h.statement, h.confirmIf, h.refuteIf, h.expectedStage, h.expectedReliability, h.expectedClaimType, JSON.stringify(h.mappingNodeIds), h.state, h.approval ? JSON.stringify(h.approval) : null, h.review ? JSON.stringify(h.review) : null, h.createdAt, h.updatedAt),
      ...pages.map((page) => this.insertPage(page)),
    ];
    await this.db.batch(statements);
  }

  private insertPage(page: HypothesisPage) {
    return this.db.prepare("INSERT INTO ci_hypothesis_pages (id, hypothesis_id, node_id, url, origin, why_selected, approved, collection_status, safe_error_code, manifest_id, evidence_id, transport) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(page.id, page.hypothesisId, page.nodeId, page.url, page.origin, page.whySelected, page.approved ? 1 : 0, page.collectionStatus, page.safeErrorCode, page.manifestId, page.evidenceId, page.transport);
  }

  async getHypothesis(id: string) {
    const row = await this.db.prepare("SELECT * FROM ci_hypotheses WHERE id = ?").bind(id).first<Row>();
    if (!row) return null;
    const { results } = await this.db.prepare("SELECT * FROM ci_hypothesis_pages WHERE hypothesis_id = ? ORDER BY rowid").bind(id).all<Row>();
    return { hypothesis: hypothesisFrom(row), pages: results.map(pageFrom) };
  }

  async updateHypothesis(id: string, patch: Partial<HypothesisRecord>) {
    const sets: string[] = []; const values: unknown[] = [];
    const map: Record<string, [string, (v: never) => unknown]> = {
      state: ["state", (v) => v], statement: ["statement", (v) => v], updatedAt: ["updated_at", (v) => v],
      approval: ["approval_json", (v) => (v ? JSON.stringify(v) : null)], review: ["review_json", (v) => (v ? JSON.stringify(v) : null)],
    };
    for (const [key, value] of Object.entries(patch)) {
      const entry = map[key];
      if (!entry) continue;
      sets.push(`${entry[0]} = ?`); values.push(entry[1](value as never));
    }
    if (sets.length) await this.db.prepare(`UPDATE ci_hypotheses SET ${sets.join(", ")} WHERE id = ?`).bind(...values, id).run();
  }

  async addPages(pages: HypothesisPage[]) { if (pages.length) await this.db.batch(pages.map((page) => this.insertPage(page))); }

  async updatePage(id: string, patch: Partial<HypothesisPage>) {
    const map: Record<string, [string, (v: never) => unknown]> = {
      approved: ["approved", (v) => (v ? 1 : 0)], collectionStatus: ["collection_status", (v) => v], safeErrorCode: ["safe_error_code", (v) => v],
      manifestId: ["manifest_id", (v) => v], evidenceId: ["evidence_id", (v) => v], transport: ["transport", (v) => v],
    };
    const sets: string[] = []; const values: unknown[] = [];
    for (const [key, value] of Object.entries(patch)) {
      const entry = map[key];
      if (!entry) continue;
      sets.push(`${entry[0]} = ?`); values.push(entry[1](value as never));
    }
    if (sets.length) await this.db.prepare(`UPDATE ci_hypothesis_pages SET ${sets.join(", ")} WHERE id = ?`).bind(...values, id).run();
  }

  async removePages(ids: string[]) {
    // Only unapproved, uncollected candidates can be removed from the set.
    for (const group of chunk(ids, 50)) await this.db.batch(group.map((id) => this.db.prepare("DELETE FROM ci_hypothesis_pages WHERE id = ? AND evidence_id IS NULL").bind(id)));
  }

  async evidenceTexts(evidenceIds: string[]) {
    const out = new Map<string, { title: string; text: string }>();
    for (const group of chunk(evidenceIds, 50)) {
      if (!group.length) continue;
      const { results } = await this.db.prepare(`SELECT id, title, normalized_content FROM ci_evidence WHERE id IN (${group.map(() => "?").join(",")})`).bind(...group).all<Row>();
      for (const row of results) out.set(String(row.id), { title: String(row.title), text: String(row.normalized_content) });
    }
    return out;
  }

  async saveVerdict(record: VerdictRecord) {
    await this.db.prepare("INSERT INTO ci_hypothesis_verdicts (id, hypothesis_id, verdict, stated_verdict, confidence, quotes_json, rationale, rejections_json, task_id, provider_id, model_id, schema_version, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(record.id, record.hypothesisId, record.verdict, record.statedVerdict, record.confidence, JSON.stringify({ confirm: record.confirmQuotes, refute: record.refuteQuotes }), record.rationale, JSON.stringify(record.rejections), record.taskId, record.providerId, record.modelId, "ci_doc_verdict_v1", record.createdAt).run();
  }

  async openHypotheses(createdBefore: string) {
    const { results } = await this.db.prepare("SELECT * FROM ci_hypotheses WHERE created_at < ? AND state NOT IN ('accepted','rejected','expired')").bind(createdBefore).all<Row>();
    return results.map(hypothesisFrom);
  }
}

export class D1HostLedger implements HostLedger {
  constructor(private readonly db: D1Database) {}
  async get(host: string): Promise<HostState> {
    const row = await this.db.prepare("SELECT * FROM ci_host_access WHERE host = ?").bind(host).first<Row>();
    if (!row) return freshHostState();
    return {
      level: num(row.level) as HostState["level"], levelExpiresAt: row.level_expires_at == null ? null : num(row.level_expires_at),
      consecutiveFailures: num(row.consecutive_failures), blockedUntil: row.blocked_until == null ? null : num(row.blocked_until),
      lastRequestAt: row.last_request_at == null ? null : num(row.last_request_at), dayKey: String(row.day_key ?? ""), dayCount: num(row.day_count), doNotScan: num(row.do_not_scan) === 1, overrideUntil: row.override_until == null ? null : num(row.override_until),
    };
  }
  async put(host: string, s: HostState) {
    await this.db.prepare("INSERT INTO ci_host_access (host, level, level_expires_at, consecutive_failures, blocked_until, last_request_at, day_key, day_count, do_not_scan, override_until) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(host) DO UPDATE SET level = excluded.level, level_expires_at = excluded.level_expires_at, consecutive_failures = excluded.consecutive_failures, blocked_until = excluded.blocked_until, last_request_at = excluded.last_request_at, day_key = excluded.day_key, day_count = excluded.day_count, do_not_scan = excluded.do_not_scan, override_until = excluded.override_until")
      .bind(host, s.level, s.levelExpiresAt, s.consecutiveFailures, s.blockedUntil, s.lastRequestAt, s.dayKey, s.dayCount, s.doNotScan ? 1 : 0, s.overrideUntil).run();
  }
  async listOverrides(now: number) {
    const rows = await this.db.prepare("SELECT host, override_until AS until FROM ci_host_access WHERE override_until > ? ORDER BY host").bind(now).all<Row>();
    return rows.results.map((row) => ({ host: String(row.host), until: num(row.until) }));
  }

  async logEscalation(event: { host: string; from: number; to: number; reason: string; at: string; operationId?: string | null }) {
    await this.db.prepare("INSERT INTO ci_host_escalations (id, host, from_level, to_level, reason, operation_id, created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), event.host, event.from, event.to, event.reason, event.operationId ?? null, event.at).run();
  }
}

export class D1CaptureSettings implements CaptureSettingsStore {
  constructor(private readonly db: D1Database) {}
  async getSelected(): Promise<CaptureProvider> {
    const row = await this.db.prepare("SELECT selected_tool FROM ci_capture_settings WHERE id = 1").first<Row>();
    return row?.selected_tool === "browserless" ? "browserless" : "firecrawl";
  }
  async setSelected(provider: CaptureProvider, at: string) {
    await this.db.prepare("INSERT INTO ci_capture_settings (id, selected_tool, updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET selected_tool = excluded.selected_tool, updated_at = excluded.updated_at").bind(provider, at).run();
  }
}

export class D1PolicyAcknowledgement implements PolicyAcknowledgementStore {
  constructor(private readonly db: D1Database, private readonly policyVersion = "1.0.0") {}
  async isAcknowledged() {
    return Boolean(await this.db.prepare("SELECT 1 AS ok FROM ci_scan_policy_acknowledgements WHERE policy_version = ? LIMIT 1").bind(this.policyVersion).first());
  }
  async acknowledge(by: string, at: string) {
    await this.db.prepare("INSERT INTO ci_scan_policy_acknowledgements (id, policy_version, acknowledged_by, acknowledged_at) VALUES (?,?,?,?)").bind(crypto.randomUUID(), this.policyVersion, by, at).run();
  }
}
