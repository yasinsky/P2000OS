import { tableExists } from "../table-exists";
import { ERROR_PAGE_SQL } from "./capture-quality";
import { D1GeoRepository } from "./geo-repository";
import { LISTING_PAGE_TYPES } from "./page-type";
import { GEO_LADDER_VERSION, geoLayerEnabled, signalGeoCandidates } from "./geo-shadow";
import type { CiEvidenceProduct } from "./evidence-products";
import type { CiFeedbackRecord } from "./feedback";
import type { ProfileScanEvidenceDocument } from "./profile-scan";
import type {
  AcceptedSignalSummary,
  SignalEvidenceRef,
  SignalEvidenceSource,
  SignalInsert,
  SignalRelationRow,
  SignalStore,
  StoredSignalCandidate,
} from "./signal-extraction";
import type { StageRecord } from "./stage-classification";
import { CI_BUYING_STAGES } from "./stage-prior";
import type { TimelineSignalItem, TimelineStageItem } from "./timeline";
import type { CiSignalRelationType } from "./signals-vocabulary";
import type { CiCompany, CiOperation, CiSignalCandidateSet } from "./types";
import type { SignalOccurrence, SignalPresence } from "./signal-age";
import type { TopicPeerRow } from "./change-brief";

/**
 * Persistence for signals, signal evidence, relations and the buying-stage record
 * (migration 0031). Operations, feedback and processed-evidence writes delegate to the
 * main repository so there is one ledger. ci_evidence is never written here.
 */

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const num = (value: unknown) => (typeof value === "number" ? value : Number(value ?? 0) || 0);

export interface SignalCiRepository {
  createOperation(input: Omit<CiOperation, "companyName">): Promise<unknown>;
  updateOperation(operationId: string, update: Parameters<SignalStore["updateOperation"]>[1]): Promise<unknown>;
  addFeedback(record: CiFeedbackRecord): Promise<unknown>;
  markEvidenceProcessed(evidenceIds: string[], product: CiEvidenceProduct, now: string): Promise<unknown>;
  getCompany(id: string): Promise<CiCompany | null>;
}

export type EvidenceStageRecord = StageRecord;

export interface EvidenceStageView extends EvidenceStageRecord {
  /** The stage the classification row holds now (may be a user correction). */
  currentSlug: string | null;
  currentConfidence: number | null;
  currentSource: string | null;
  corrected: boolean;
}

export interface StoredSignal {
  id: string;
  companyId: string;
  companyName: string;
  statement: string;
  claimType: 1 | 2 | 3 | 4;
  confidence: number;
  state: "accepted" | "edited";
  stagePrior: string | null;
  stageAi: string | null;
  occurrenceCount: number;
  createdAt: string;
  reviewedAt: string | null;
  originalStatement: string | null;
  relations: SignalRelationRow[];
  evidence: Array<{ evidenceId: string; evidenceTitle: string; spanId: string; excerpt: string; isOccurrence: boolean; url: string | null }>;
}

export interface SignalFilters {
  evidenceId?: string;
  id?: string;
  companyId?: string;
  companyIds?: string[];
  claimType?: number;
  stage?: string;
  relationType?: string;
  relationValue?: string;
  /** Only signals linked to this product, partner, regulation, format or certification. */
  entityKind?: string;
  entityId?: string;
  /** Market ids to match (already expanded to their members), by a stored targeting affinity. */
  geoMarkets?: string[];
  /** Only signals with no stored targeting affinity (market not identified). */
  geoUnknown?: boolean;
  /** Only these signals, in the usual order (a page chosen after refinement). */
  ids?: string[];
  limit?: number;
  offset?: number;
}

export interface FunnelCoverage {
  total: number;
  classified: number;
  unclassified: number;
  stages: Array<{ slug: string; label: string; count: number }>;
}

function mapSignalCandidate(row: Row, evidence: SignalEvidenceRef[], relations: SignalRelationRow[]): StoredSignalCandidate {
  return {
    id: String(row.id),
    companyId: String(row.companyId),
    operationId: String(row.operationId),
    statement: String(row.statement),
    claimType: num(row.claimType) as 1 | 2 | 3 | 4,
    confidence: num(row.confidence),
    rationale: String(row.rationale ?? ""),
    matchesSignalId: text(row.matchesSignalId),
    stagePrior: text(row.stagePrior),
    stageAi: text(row.stageAi),
    providerId: text(row.providerId),
    modelId: text(row.modelId),
    createdAt: String(row.createdAt),
    evidence,
    relations,
  };
}

function toPeerRow(row: Row): TopicPeerRow {
  let timePhrases: string[] = [];
  try {
    const parsed = JSON.parse(String(row.timePhrases ?? "[]"));
    if (Array.isArray(parsed)) timePhrases = parsed.filter((item): item is string => typeof item === "string");
  } catch { /* a malformed list only means no stated date */ }
  return {
    topic: String(row.topic), signalId: String(row.signalId), companyId: String(row.companyId), companyName: String(row.companyName),
    publishedAt: (row.publishedAt as string | null) ?? null, firstSeenAt: (row.firstSeenAt as string | null) ?? null, timePhrases,
  };
}

export class D1SignalRepository implements SignalStore, SignalEvidenceSource {
  constructor(readonly db: D1Database, private readonly ci: SignalCiRepository) {}

  // --- Delegated ledger writes ---------------------------------------------------
  createOperation(input: Omit<CiOperation, "companyName">) { return this.ci.createOperation(input); }
  updateOperation(operationId: string, update: Parameters<SignalStore["updateOperation"]>[1]) { return this.ci.updateOperation(operationId, update); }
  addFeedback(record: CiFeedbackRecord) { return this.ci.addFeedback(record); }
  markEvidenceProcessed(evidenceIds: string[], product: CiEvidenceProduct, now: string) { return this.ci.markEvidenceProcessed(evidenceIds, product, now); }
  getCompany(id: string) { return this.ci.getCompany(id); }

  private tableExists(name: string) {
    return tableExists(this.db, name);
  }

  // --- Extraction context --------------------------------------------------------
  async listAcceptedSignalsForMatching(companyId: string): Promise<AcceptedSignalSummary[]> {
    const result = await this.db.prepare(`
      SELECT id, statement, normalized_statement AS normalizedStatement FROM ci_signals
      WHERE company_id = ? AND state IN ('accepted','edited') ORDER BY created_at DESC LIMIT 200
    `).bind(companyId).all<Row>();
    return result.results.map((row) => ({ id: String(row.id), statement: String(row.statement), normalizedStatement: String(row.normalizedStatement) }));
  }

  /** Proposed signals of every open set: the claims already waiting for a decision. */
  async listPendingSignalsForMatching(companyId: string): Promise<AcceptedSignalSummary[]> {
    const result = await this.db.prepare(`
      SELECT id, statement, normalized_statement AS normalizedStatement FROM ci_signals
      WHERE company_id = ? AND state = 'proposed' ORDER BY created_at DESC LIMIT 200
    `).bind(companyId).all<Row>();
    return result.results.map((row) => ({ id: String(row.id), statement: String(row.statement), normalizedStatement: String(row.normalizedStatement) }));
  }

  /** Closes every proposed signal of a company without a judgement; returns the review sets they belonged to. */
  async closeProposedSignals(companyId: string, input: { reason: string; reviewedAt: string }) {
    const sets = await this.db.prepare("SELECT DISTINCT operation_id AS operationId FROM ci_signals WHERE company_id = ? AND state = 'proposed' AND operation_id IS NOT NULL").bind(companyId).all<Row>();
    const result = await this.db.prepare(`
      UPDATE ci_signals SET state = 'rejected', rejection_reason = ?, reviewed_at = ? WHERE company_id = ? AND state = 'proposed'
    `).bind(input.reason, input.reviewedAt, companyId).run();
    return { signals: Number(result.meta?.changes ?? 0), operationIds: sets.results.map((row) => String(row.operationId)) };
  }

  /** For pages a page-type pass classified as a listing, the type and the items found, in page order. */
  async listListingItems(evidenceIds: string[]): Promise<Map<string, { pageType: string; items: Array<{ title: string; dateIso: string | null; teaser: string }> }>> {
    const listings = new Map<string, { pageType: string; items: Array<{ title: string; dateIso: string | null; teaser: string }> }>();
    if (!evidenceIds.length || !(await this.tableExists("ci_page_items")) || !(await this.tableExists("ci_page_structures"))) return listings;
    const types = [...LISTING_PAGE_TYPES];
    for (let i = 0; i < evidenceIds.length; i += 60) {
      const chunk = evidenceIds.slice(i, i + 60);
      const { results } = await this.db.prepare(`
        SELECT it.evidence_id AS evidenceId, ps.page_type AS pageType, it.title AS title, it.teaser AS teaser,
          CASE WHEN it.date_precision = 'month' THEN substr(it.date_iso, 1, 7) ELSE it.date_iso END AS dateIso
        FROM ci_page_items it JOIN ci_page_structures ps ON ps.evidence_id = it.evidence_id
        WHERE it.evidence_id IN (${chunk.map(() => "?").join(",")}) AND ps.page_type IN (${types.map(() => "?").join(",")})
        ORDER BY it.evidence_id, it.ordinal
      `).bind(...chunk, ...types).all<Row>();
      for (const row of results) {
        const id = String(row.evidenceId);
        if (!listings.has(id)) listings.set(id, { pageType: String(row.pageType), items: [] });
        listings.get(id)!.items.push({ title: String(row.title ?? ""), dateIso: row.dateIso ? String(row.dateIso) : null, teaser: String(row.teaser ?? "") });
      }
    }
    return listings;
  }

  /** The names of the products on the company profile, for reading help and forum indexes. */
  async listProductNames(company: { id: string; name: string; productUrls: string[] }): Promise<string[]> {
    try {
      const { listCompanyProducts } = await import("./company-products");
      return (await listCompanyProducts(this.db, company)).products.map((product) => product.name).filter(Boolean);
    } catch {
      return [];
    }
  }

  /** For each page, the hash of the text read in each window. */
  /** The text of the company's other pages captured before this one, for spotting site-wide repeats. */
  async listEarlierPages(evidenceId: string): Promise<string[]> {
    const result = await this.db.prepare(`
      SELECT substr(o.normalized_content, 1, 60000) AS content
      FROM ci_evidence e
      JOIN ci_evidence o ON o.company_id = e.company_id AND o.id <> e.id
      WHERE e.id = ?
        AND COALESCE(o.canonical_url, o.original_url) <> COALESCE(e.canonical_url, e.original_url)
        AND o.duplicate_of_id IS NULL AND o.normalized_content <> ''
        AND o.retrieved_at < e.retrieved_at
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = o.id)
      ORDER BY o.retrieved_at DESC LIMIT 40
    `).bind(evidenceId).all<Row>();
    return result.results.map((row) => String(row.content ?? ""));
  }

  async listSignalCoverage(evidenceIds: string[]): Promise<Map<string, Map<number, string>>> {
    const coverage = new Map<string, Map<number, string>>();
    const ids = [...new Set(evidenceIds)];
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      const { results } = await this.db.prepare(`SELECT evidence_id AS evidenceId, window_index AS windowIndex, content_hash AS hash FROM ci_signal_coverage WHERE evidence_id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk).all<Row>();
      for (const row of results) {
        const id = String(row.evidenceId);
        if (!coverage.has(id)) coverage.set(id, new Map());
        coverage.get(id)!.set(num(row.windowIndex), String(row.hash));
      }
    }
    return coverage;
  }

  async markSignalCoverage(rows: Array<{ evidenceId: string; windowIndex: number; hash: string }>, operationId: string, now: string) {
    if (!rows.length) return;
    await this.db.batch(rows.map((row) => this.db.prepare(`
      INSERT INTO ci_signal_coverage (evidence_id, window_index, content_hash, operation_id, covered_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(evidence_id, window_index) DO UPDATE SET content_hash = excluded.content_hash, operation_id = excluded.operation_id, covered_at = excluded.covered_at
    `).bind(row.evidenceId, row.windowIndex, row.hash, operationId, now)));
  }

  /** Forgets what was read of a company's pages, so the next clean run reads them whole. */
  async clearSignalCoverage(companyId: string) {
    await this.db.prepare("DELETE FROM ci_signal_coverage WHERE evidence_id IN (SELECT id FROM ci_evidence WHERE company_id = ?)").bind(companyId).run();
  }

  /** One page of the company's usable evidence for a clean run, newest first; read markers are ignored. */
  async listSignalEvidencePage(companyId: string, offset: number, limit: number) {
    const base = `
      FROM ci_evidence e
      WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        AND e.normalized_content <> ''
        AND NOT ${ERROR_PAGE_SQL}`;
    const [total, page] = await Promise.all([
      this.db.prepare(`SELECT COUNT(*) AS n ${base}`).bind(companyId).first<Row>(),
      this.db.prepare(`SELECT e.id, e.title, COALESCE(e.canonical_url, e.original_url) AS url, e.normalized_content AS content ${base} ORDER BY e.retrieved_at DESC, e.id LIMIT ? OFFSET ?`)
        .bind(companyId, Math.min(20, Math.max(1, limit)), Math.max(0, offset)).all<Row>(),
    ]);
    return {
      total: num(total?.n),
      /** Rows this page covered, including pages without a URL that cannot be read. The next offset advances by this. */
      rows: page.results.length,
      documents: page.results.flatMap((row) => row.url ? [{ id: String(row.id), canonicalUrl: String(row.url), title: String(row.title ?? ""), normalizedContent: String(row.content ?? "") }] : []),
    };
  }

  async listPersonaTitles() {
    if (!await this.tableExists("persona_profiles")) return [];
    const result = await this.db.prepare("SELECT id, profile_json AS profileJson FROM persona_profiles ORDER BY created_at, id").all<Row>();
    return result.results.flatMap((row) => {
      try {
        const title = (JSON.parse(String(row.profileJson)) as { title?: unknown }).title;
        return typeof title === "string" && title.trim() ? [{ id: String(row.id), title: title.trim() }] : [];
      } catch {
        return [];
      }
    });
  }

  async listEventIds(companyId: string): Promise<Set<string> | null> {
    if (!await this.tableExists("ci_events")) return null;
    const result = await this.db.prepare("SELECT id FROM ci_events WHERE company_id = ? AND state IN ('proposed','accepted') LIMIT 400").bind(companyId).all<Row>();
    return new Set(result.results.map((row) => String(row.id)));
  }

  async listSignalEvidence(companyId: string, limit: number, options: { onlyUnprocessed?: boolean } = {}): Promise<ProfileScanEvidenceDocument[]> {
    const result = await this.db.prepare(`
      SELECT e.id, e.title, COALESCE(e.canonical_url, e.original_url) AS url, e.normalized_content AS content
      FROM ci_evidence e
      WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        AND e.normalized_content <> ''
        AND NOT ${ERROR_PAGE_SQL}
        ${options.onlyUnprocessed ? `AND (
          NOT EXISTS (SELECT 1 FROM ci_evidence_products p WHERE p.evidence_id = e.id AND p.product_type = 'signal')
          OR (LENGTH(e.normalized_content) > 40000 AND NOT EXISTS (SELECT 1 FROM ci_signal_coverage c WHERE c.evidence_id = e.id AND c.window_index > 0))
        )` : ""}
      ORDER BY CASE WHEN EXISTS (
          SELECT 1 FROM ci_evidence_products p WHERE p.evidence_id = e.id AND p.product_type = 'signal'
        ) THEN 1 ELSE 0 END,
        e.retrieved_at DESC LIMIT ?
    `).bind(companyId, Math.min(20, Math.max(1, limit))).all<Row>();
    return result.results.flatMap((row) => row.url ? [{
      id: String(row.id),
      canonicalUrl: String(row.url),
      title: String(row.title ?? ""),
      normalizedContent: String(row.content ?? ""),
    }] : []);
  }

  // --- Signals ---------------------------------------------------------------------
  async insertSignalCandidates(rows: SignalInsert[]) {
    const statements: D1PreparedStatement[] = [];
    for (const row of rows) {
      statements.push(this.db.prepare(`
        INSERT INTO ci_signals (
          id, company_id, statement, normalized_statement, claim_type, confidence, rationale, state,
          stage_prior, stage_ai, operation_id, scan_id, matches_signal_id, provider_id, model_id,
          extraction_version, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        row.id, row.companyId, row.statement, row.normalizedStatement, row.claimType, row.confidence, row.rationale,
        row.stagePrior, row.stageAi, row.operationId, row.scanId, row.matchesSignalId, row.providerId, row.modelId,
        "1.0.0", row.createdAt,
      ));
      for (const ref of row.evidence) {
        statements.push(this.db.prepare(`
          INSERT OR IGNORE INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, claim, is_occurrence, created_at)
          VALUES (?, ?, ?, ?, ?, 0, ?)
        `).bind(row.id, ref.evidenceId, ref.spanId, ref.excerpt, ref.claim, row.createdAt));
      }
      for (const relation of row.relations) {
        statements.push(this.db.prepare(`
          INSERT OR IGNORE INTO ci_signal_relations (signal_id, relation_type, value, ref_id) VALUES (?, ?, ?, ?)
        `).bind(row.id, relation.relationType, relation.value, relation.refId));
      }
    }
    if (statements.length) await this.db.batch(statements);
    await this.recordGeoForSignals(rows);
  }

  /**
   * Geo affinities for new signals (migration 0060): the statement and cited excerpts, the model's
   * geography relations, and what the cited evidence pages already carry (locale path, ccTLD).
   * Best effort: a failure here never affects the signal that was just saved.
   */
  private async recordGeoForSignals(rows: SignalInsert[]) {
    try {
      if (!rows.length || !geoLayerEnabled() || !(await this.tableExists("ci_geo_affinities"))) return;
      const geo = new D1GeoRepository(this.db);
      const fromEvidence = await geo.listAffinities("evidence", [...new Set(rows.flatMap((row) => row.evidence.map((ref) => ref.evidenceId)))]);
      for (const row of rows) {
        const candidates = signalGeoCandidates({
          statement: row.statement,
          excerpts: row.evidence.map((ref) => ref.excerpt),
          geography: row.relations.filter((r) => r.relationType === "geography").map((r) => r.value),
          evidenceIds: row.evidence.map((ref) => ref.evidenceId),
        }, fromEvidence);
        await geo.saveCandidates("signal", row.id, candidates, row.createdAt);
        await geo.markProcessed("signal", row.id, GEO_LADDER_VERSION, row.createdAt);
      }
    } catch {
      // Observation only.
    }
  }

  /** Adds evidence as occurrences of an existing signal. Returns how many new evidence documents it corroborates with. */
  async addSignalOccurrences(signalId: string, refs: SignalEvidenceRef[], now: string) {
    const known = await this.db.prepare("SELECT DISTINCT evidence_id AS evidenceId FROM ci_signal_evidence WHERE signal_id = ?").bind(signalId).all<Row>();
    const knownEvidence = new Set(known.results.map((row) => String(row.evidenceId)));
    const newDocuments = new Set(refs.map((ref) => ref.evidenceId).filter((id) => !knownEvidence.has(id)));
    if (!refs.length) return 0;
    await this.db.batch(refs.map((ref) => this.db.prepare(`
      INSERT OR IGNORE INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, claim, is_occurrence, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `).bind(signalId, ref.evidenceId, ref.spanId, ref.excerpt, ref.claim, now)));
    return newDocuments.size;
  }

  private async loadCandidateParts(ids: string[]) {
    if (!ids.length) return { evidence: new Map<string, SignalEvidenceRef[]>(), relations: new Map<string, SignalRelationRow[]>() };
    const marks = ids.map(() => "?").join(",");
    const [evidence, relations] = await Promise.all([
      this.db.prepare(`
        SELECT se.signal_id AS signalId, se.evidence_id AS evidenceId, se.span_id AS spanId, se.excerpt, se.claim,
          COALESCE(e.canonical_url, e.original_url) AS url
        FROM ci_signal_evidence se JOIN ci_evidence e ON e.id = se.evidence_id
        WHERE se.signal_id IN (${marks}) ORDER BY se.is_occurrence, se.created_at, se.span_id
      `).bind(...ids).all<Row>(),
      this.db.prepare(`
        SELECT signal_id AS signalId, relation_type AS relationType, value, ref_id AS refId
        FROM ci_signal_relations WHERE signal_id IN (${marks}) ORDER BY relation_type, value
      `).bind(...ids).all<Row>(),
    ]);
    const evidenceBy = new Map<string, SignalEvidenceRef[]>();
    for (const row of evidence.results) {
      const list = evidenceBy.get(String(row.signalId)) ?? [];
      list.push({ evidenceId: String(row.evidenceId), spanId: String(row.spanId), excerpt: String(row.excerpt), claim: text(row.claim), sourceUrl: String(row.url ?? "") });
      evidenceBy.set(String(row.signalId), list);
    }
    const relationsBy = new Map<string, SignalRelationRow[]>();
    for (const row of relations.results) {
      const list = relationsBy.get(String(row.signalId)) ?? [];
      list.push({ relationType: String(row.relationType) as CiSignalRelationType, value: String(row.value), refId: text(row.refId) });
      relationsBy.set(String(row.signalId), list);
    }
    return { evidence: evidenceBy, relations: relationsBy };
  }

  async listProposedSignalsForSet(companyId: string, setId: string): Promise<StoredSignalCandidate[]> {
    const result = await this.db.prepare(`
      SELECT id, company_id AS companyId, operation_id AS operationId, statement, claim_type AS claimType, confidence,
        rationale, matches_signal_id AS matchesSignalId, stage_prior AS stagePrior, stage_ai AS stageAi,
        provider_id AS providerId, model_id AS modelId, created_at AS createdAt
      FROM ci_signals WHERE company_id = ? AND operation_id = ? AND state = 'proposed'
      ORDER BY confidence DESC, created_at, id
    `).bind(companyId, setId).all<Row>();
    const parts = await this.loadCandidateParts(result.results.map((row) => String(row.id)));
    return result.results.map((row) => mapSignalCandidate(row, parts.evidence.get(String(row.id)) ?? [], parts.relations.get(String(row.id)) ?? []));
  }

  /** Every proposed signal of a company across open sets. */
  async listProposedSignalsForCompany(companyId: string): Promise<StoredSignalCandidate[]> {
    const result = await this.db.prepare(`
      SELECT id, company_id AS companyId, operation_id AS operationId, statement, claim_type AS claimType, confidence,
        rationale, matches_signal_id AS matchesSignalId, stage_prior AS stagePrior, stage_ai AS stageAi,
        provider_id AS providerId, model_id AS modelId, created_at AS createdAt
      FROM ci_signals WHERE company_id = ? AND state = 'proposed' ORDER BY confidence DESC, created_at, id
    `).bind(companyId).all<Row>();
    const ids = result.results.map((row) => String(row.id));
    const evidence = new Map<string, SignalEvidenceRef[]>();
    const relations = new Map<string, SignalRelationRow[]>();
    for (let index = 0; index < ids.length; index += 80) {
      const parts = await this.loadCandidateParts(ids.slice(index, index + 80));
      parts.evidence.forEach((value, key) => evidence.set(key, value));
      parts.relations.forEach((value, key) => relations.set(key, value));
    }
    return result.results.map((row) => mapSignalCandidate(row, evidence.get(String(row.id)) ?? [], relations.get(String(row.id)) ?? []));
  }

  /** Candidate sets with proposed items for the shared review queue (one set per signal_extraction operation). */
  async listSignalCandidateSets(companyId: string): Promise<CiSignalCandidateSet[]> {
    const sets = await this.db.prepare(`
      SELECT DISTINCT operation_id AS operationId FROM ci_signals
      WHERE company_id = ? AND state = 'proposed' AND operation_id IS NOT NULL
      ORDER BY created_at DESC LIMIT 10
    `).bind(companyId).all<Row>();
    const result: CiSignalCandidateSet[] = [];
    for (const set of sets.results) {
      const setId = String(set.operationId);
      const items = await this.listProposedSignalsForSet(companyId, setId);
      if (!items.length) continue;
      const matchIds = [...new Set(items.flatMap((item) => item.matchesSignalId ? [item.matchesSignalId] : []))];
      const matched = matchIds.length
        ? await this.db.prepare(`SELECT id, statement FROM ci_signals WHERE id IN (${matchIds.map(() => "?").join(",")})`).bind(...matchIds).all<Row>()
        : { results: [] as Row[] };
      const matchStatements = new Map(matched.results.map((row) => [String(row.id), String(row.statement)]));
      result.push({
        id: setId,
        companyId,
        operationId: setId,
        status: "pending_review",
        createdAt: items[0]!.createdAt,
        items: items.map((item) => ({
          id: item.id,
          companyId,
          status: "proposed" as const,
          confidence: item.confidence,
          rationale: item.rationale,
          createdAt: item.createdAt,
          statement: item.statement,
          claimType: item.claimType,
          matchesSignalId: item.matchesSignalId,
          matchesStatement: item.matchesSignalId ? matchStatements.get(item.matchesSignalId) ?? null : null,
          relations: item.relations.map((relation) => ({ relationType: relation.relationType, value: relation.value, refId: relation.refId })),
          evidenceReferences: item.evidence.map((ref) => ({ evidenceId: ref.evidenceId, excerpt: ref.excerpt, claim: ref.claim ?? "", sourceUrl: ref.sourceUrl })),
        })),
      });
    }
    return result;
  }

  async listSignalCorrections(companyId: string) {
    const [signals, notes] = await Promise.all([
      this.db.prepare(`
        SELECT statement, original_statement AS originalStatement, state FROM ci_signals
        WHERE company_id = ? AND ((state = 'rejected' AND merged_into_id IS NULL AND COALESCE(rejection_reason, '') <> 'queue_reset') OR state = 'edited')
        ORDER BY reviewed_at DESC LIMIT 12
      `).bind(companyId).all<Row>(),
      this.db.prepare(`
        SELECT a.body, a.created_at FROM ci_annotations a JOIN ci_evidence e ON a.entity_type = 'evidence' AND a.entity_id = e.id
        WHERE e.company_id = ?
        UNION ALL
        SELECT body, created_at FROM ci_annotations WHERE entity_type = 'assistant_question' AND entity_id LIKE ? || '|%'
        ORDER BY created_at DESC LIMIT 8
      `).bind(companyId, companyId).all<Row>(),
    ]);
    return {
      rejected: signals.results.filter((row) => row.state === "rejected").map((row) => String(row.statement)),
      edited: signals.results.filter((row) => row.state === "edited" && row.originalStatement).map((row) => ({ from: String(row.originalStatement), to: String(row.statement) })),
      notes: notes.results.map((row) => String(row.body)),
    };
  }

  /** AI filing: accepted without a reviewer, so `reviewed_at` stays empty until someone decides. */
  async fileAutomatically(id: string) {
    const result = await this.db.prepare("UPDATE ci_signals SET state = 'accepted' WHERE id = ? AND state = 'proposed'").bind(id).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async decideAutoFiled(id: string, decision: "confirm" | "reject", reviewedAt: string) {
    const result = await this.db.prepare(`
      UPDATE ci_signals SET state = ?, rejection_reason = ?, reviewed_at = ?
      WHERE id = ? AND state = 'accepted' AND reviewed_at IS NULL
    `).bind(decision === "confirm" ? "accepted" : "rejected", decision === "confirm" ? null : "auto_filed_rejected", reviewedAt, id).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async decideSignal(input: Parameters<SignalStore["decideSignal"]>[0]) {
    const statements = [this.db.prepare(`
      UPDATE ci_signals SET state = ?,
        statement = COALESCE(?, statement),
        normalized_statement = COALESCE(?, normalized_statement),
        original_statement = COALESCE(?, original_statement),
        rejection_reason = ?, merged_into_id = ?, reviewed_at = ?
      WHERE id = ? AND state = 'proposed'
    `).bind(
      input.state, input.statement ?? null, input.normalizedStatement ?? null, input.originalStatement ?? null,
      input.rejectionReason ?? null, input.mergedIntoId ?? null, input.reviewedAt, input.id,
    )];
    await this.db.batch(statements);
  }

  async enrichSignal(signalId: string, input: { statement: string; normalizedStatement: string; relations: SignalRelationRow[]; reviewedAt: string }) {
    const statements = [this.db.prepare(`
      UPDATE ci_signals SET original_statement = COALESCE(original_statement, statement), statement = ?, normalized_statement = ?,
        state = 'edited', reviewed_at = ?
      WHERE id = ? AND state IN ('accepted','edited')
    `).bind(input.statement, input.normalizedStatement, input.reviewedAt, signalId)];
    for (const relation of input.relations) {
      statements.push(this.db.prepare(`
        INSERT OR IGNORE INTO ci_signal_relations (signal_id, relation_type, value, ref_id) VALUES (?, ?, ?, ?)
      `).bind(signalId, relation.relationType, relation.value, relation.refId));
    }
    await this.db.batch(statements);
  }

  async countProposedSignals(setId: string) {
    const row = await this.db.prepare("SELECT COUNT(*) AS n FROM ci_signals WHERE operation_id = ? AND state = 'proposed'").bind(setId).first<Row>();
    return num(row?.n);
  }

  /** Accepted and edited signals with relations, evidence spans and occurrence counts (Exploration → Signals). */
  /**
   * The wording of every accepted signal with its company, and nothing else. Reading the full
   * signals binds one parameter per signal, and D1 allows 100, so a list this long cannot use listSignals.
   */
  async listAcceptedStatements(limit = 1000): Promise<Array<{ statement: string; companyName: string }>> {
    const { results } = await this.db.prepare(`
      SELECT s.statement AS statement, c.name AS companyName FROM ci_signals s JOIN ci_companies c ON c.id = s.company_id
      WHERE s.state IN ('accepted','edited') AND c.status = 'active' ORDER BY s.created_at DESC, s.id LIMIT ?
    `).bind(Math.min(2000, Math.max(1, limit))).all<Row>();
    return results.map((row) => ({ statement: String(row.statement), companyName: String(row.companyName) }));
  }

  /** Every accepted signal on the given topics, with the facts a date is worked out from. */
  async listTopicPeers(topics: string[]): Promise<TopicPeerRow[]> {
    if (!topics.length || !(await this.tableExists("ci_signal_relations"))) return [];
    const { results } = await this.db.prepare(`
      SELECT r.value AS topic, s.id AS signalId, s.company_id AS companyId, c.name AS companyName,
        MIN(COALESCE(e.published_at, pd.published_on)) AS publishedAt, MIN(e.retrieved_at) AS firstSeenAt,
        (SELECT json_group_array(t.value) FROM ci_signal_relations t WHERE t.signal_id = s.id AND t.relation_type = 'time_context') AS timePhrases
      FROM ci_signal_relations r
      JOIN ci_signals s ON s.id = r.signal_id
      JOIN ci_companies c ON c.id = s.company_id
      LEFT JOIN ci_signal_evidence se ON se.signal_id = s.id
      LEFT JOIN ci_evidence e ON e.id = se.evidence_id
      LEFT JOIN ci_evidence_dates pd ON pd.evidence_id = e.id
      WHERE r.relation_type = 'taxonomy_term' AND r.value IN (SELECT value FROM json_each(?))
        AND s.state IN ('accepted','edited') AND c.status = 'active'
      GROUP BY r.value, s.id
      LIMIT 5000
    `).bind(JSON.stringify(topics)).all<Row>();
    return results.map(toPeerRow);
  }

  /** Every accepted signal linked to the given tracked regulations, shaped like topic peers with the regulation's name as the topic. */
  async listRegulationPeers(names: string[]): Promise<TopicPeerRow[]> {
    if (!names.length || !(await this.tableExists("ci_entity_links"))) return [];
    const { results } = await this.db.prepare(`
      SELECT l.entity_name AS topic, s.id AS signalId, s.company_id AS companyId, c.name AS companyName,
        MIN(COALESCE(e.published_at, pd.published_on)) AS publishedAt, MIN(e.retrieved_at) AS firstSeenAt,
        (SELECT json_group_array(t.value) FROM ci_signal_relations t WHERE t.signal_id = s.id AND t.relation_type = 'time_context') AS timePhrases
      FROM ci_entity_links l
      JOIN ci_signals s ON l.subject_type = 'signal' AND s.id = l.subject_id
      JOIN ci_companies c ON c.id = s.company_id
      LEFT JOIN ci_signal_evidence se ON se.signal_id = s.id
      LEFT JOIN ci_evidence e ON e.id = se.evidence_id
      LEFT JOIN ci_evidence_dates pd ON pd.evidence_id = e.id
      WHERE l.entity_kind = 'regulation' AND l.entity_name IN (SELECT value FROM json_each(?))
        AND s.state IN ('accepted','edited') AND c.status = 'active'
      GROUP BY l.entity_name, s.id
      LIMIT 5000
    `).bind(JSON.stringify(names)).all<Row>();
    return results.map(toPeerRow);
  }

  private async signalConditions(filters: SignalFilters): Promise<{ where: string[]; values: unknown[]; none: boolean }> {
    const where = ["s.state IN ('accepted','edited')", "c.status = 'active'"];
    const values: unknown[] = [];
    if (filters.companyId) { where.push("s.company_id = ?"); values.push(filters.companyId); }
    if (filters.id) { where.push("s.id = ?"); values.push(filters.id); }
    if (filters.evidenceId) {
      where.push("EXISTS (SELECT 1 FROM ci_signal_evidence se WHERE se.signal_id = s.id AND se.evidence_id = ?)");
      values.push(filters.evidenceId);
    }
    if (filters.companyIds) {
      where.push("s.company_id IN (SELECT value FROM json_each(?))");
      values.push(JSON.stringify(filters.companyIds));
    }
    if (filters.claimType) { where.push("s.claim_type = ?"); values.push(filters.claimType); }
    if (filters.stage) {
      where.push(`(s.stage_prior = ? OR s.stage_ai = ? OR EXISTS (
        SELECT 1 FROM ci_signal_relations r WHERE r.signal_id = s.id AND r.relation_type = 'buying_stage' AND r.value = ?))`);
      values.push(filters.stage, filters.stage, filters.stage);
    }
    if (filters.relationType) {
      where.push(`EXISTS (SELECT 1 FROM ci_signal_relations r WHERE r.signal_id = s.id AND r.relation_type = ?${filters.relationValue ? " AND r.value = ?" : ""})`);
      values.push(filters.relationType);
      if (filters.relationValue) values.push(filters.relationValue);
    }
    if (filters.entityKind && filters.entityId) {
      if (!(await this.tableExists("ci_entity_links"))) return { where, values, none: true };
      where.push("EXISTS (SELECT 1 FROM ci_entity_links l WHERE l.subject_type = 'signal' AND l.subject_id = s.id AND l.entity_kind = ? AND l.entity_id = ?)");
      values.push(filters.entityKind, filters.entityId);
    }
    if (filters.geoMarkets?.length || filters.geoUnknown) {
      // Coarse prefilter; the page refines it with resolveAffinity so conflicts and weak hints are judged the same way everywhere.
      const live = `FROM ci_geo_affinities g WHERE g.subject_type = 'signal' AND g.subject_id = s.id AND g.relation IN ('targets','applies_in','about') AND g.state <> 'rejected'`;
      if (!(await this.tableExists("ci_geo_affinities"))) {
        if (!filters.geoUnknown) return { where, values, none: true };
      } else {
        const parts: string[] = [];
        if (filters.geoMarkets?.length) { parts.push(`EXISTS (SELECT 1 ${live} AND g.market_id IN (SELECT value FROM json_each(?)))`); values.push(JSON.stringify(filters.geoMarkets)); }
        if (filters.geoUnknown) parts.push(`NOT EXISTS (SELECT 1 ${live})`);
        where.push(`(${parts.join(" OR ")})`);
      }
    }
    if (filters.ids) { where.push("s.id IN (SELECT value FROM json_each(?))"); values.push(JSON.stringify(filters.ids)); }
    return { where, values, none: false };
  }

  /** How many accepted signals match, before any page boundary. */
  async countSignals(filters: SignalFilters = {}): Promise<number> {
    const { where, values, none } = await this.signalConditions(filters);
    if (none) return 0;
    const row = await this.db.prepare(`SELECT COUNT(*) AS n FROM ci_signals s JOIN ci_companies c ON c.id = s.company_id WHERE ${where.join(" AND ")}`).bind(...values).first<Row>();
    return num(row?.n);
  }

  /** Matching signals in display order, ids only: the cheap read a page uses to refine before it paginates. */
  async listSignalRefs(filters: SignalFilters = {}, cap = 1000): Promise<Array<{ id: string; companyId: string }>> {
    const { where, values, none } = await this.signalConditions(filters);
    if (none) return [];
    const rows = await this.db.prepare(`
      SELECT s.id, s.company_id AS companyId,
        (SELECT COUNT(DISTINCT se.evidence_id) FROM ci_signal_evidence se WHERE se.signal_id = s.id) AS occurrenceCount
      FROM ci_signals s JOIN ci_companies c ON c.id = s.company_id
      WHERE ${where.join(" AND ")}
      ORDER BY occurrenceCount DESC, s.confidence DESC, s.created_at DESC, s.id LIMIT ?
    `).bind(...values, Math.min(2000, Math.max(1, cap))).all<Row>();
    return rows.results.map((row) => ({ id: String(row.id), companyId: String(row.companyId) }));
  }

  async listSignals(filters: SignalFilters = {}): Promise<StoredSignal[]> {
    const { where, values, none } = await this.signalConditions(filters);
    if (none) return [];
    values.push(Math.min(200, Math.max(1, filters.limit ?? 100)), Math.max(0, Math.floor(filters.offset ?? 0)));
    const rows = await this.db.prepare(`
      SELECT s.id, s.company_id AS companyId, c.name AS companyName, s.statement, s.claim_type AS claimType,
        s.confidence, s.state, s.stage_prior AS stagePrior, s.stage_ai AS stageAi, s.created_at AS createdAt,
        s.reviewed_at AS reviewedAt, s.original_statement AS originalStatement,
        (SELECT COUNT(DISTINCT se.evidence_id) FROM ci_signal_evidence se WHERE se.signal_id = s.id) AS occurrenceCount
      FROM ci_signals s JOIN ci_companies c ON c.id = s.company_id
      WHERE ${where.join(" AND ")}
      ORDER BY occurrenceCount DESC, s.confidence DESC, s.created_at DESC, s.id LIMIT ? OFFSET ?
    `).bind(...values).all<Row>();
    const ids = rows.results.map((row) => String(row.id));
    if (!ids.length) return [];
    const marks = ids.map(() => "?").join(",");
    const [evidence, relations] = await Promise.all([
      this.db.prepare(`
        SELECT se.signal_id AS signalId, se.evidence_id AS evidenceId, e.title AS evidenceTitle, se.span_id AS spanId,
          se.excerpt, se.is_occurrence AS isOccurrence, COALESCE(e.canonical_url, e.original_url) AS url
        FROM ci_signal_evidence se JOIN ci_evidence e ON e.id = se.evidence_id
        WHERE se.signal_id IN (${marks}) ORDER BY se.is_occurrence, se.created_at, se.span_id
      `).bind(...ids).all<Row>(),
      this.db.prepare(`
        SELECT signal_id AS signalId, relation_type AS relationType, value, ref_id AS refId
        FROM ci_signal_relations WHERE signal_id IN (${marks}) ORDER BY relation_type, value
      `).bind(...ids).all<Row>(),
    ]);
    return rows.results.map((row) => ({
      id: String(row.id),
      companyId: String(row.companyId),
      companyName: String(row.companyName),
      statement: String(row.statement),
      claimType: num(row.claimType) as 1 | 2 | 3 | 4,
      confidence: num(row.confidence),
      state: String(row.state) as "accepted" | "edited",
      stagePrior: text(row.stagePrior),
      stageAi: text(row.stageAi),
      occurrenceCount: num(row.occurrenceCount),
      createdAt: String(row.createdAt),
      reviewedAt: text(row.reviewedAt),
      originalStatement: text(row.originalStatement),
      relations: relations.results.filter((r) => r.signalId === row.id).map((r) => ({
        relationType: String(r.relationType) as CiSignalRelationType, value: String(r.value), refId: text(r.refId),
      })),
      evidence: evidence.results.filter((r) => r.signalId === row.id).map((r) => ({
        evidenceId: String(r.evidenceId), evidenceTitle: String(r.evidenceTitle ?? ""), spanId: String(r.spanId),
        excerpt: String(r.excerpt), isOccurrence: Boolean(num(r.isOccurrence)), url: text(r.url),
      })),
    }));
  }

  /** The most distinct pages carrying any accepted signal this evidence supports (1 when none). */
  async maxSignalOccurrencesForEvidence(evidenceId: string) {
    const row = await this.db.prepare(`
      SELECT MAX(pages) AS pages FROM (
        SELECT COUNT(DISTINCT other.evidence_id) AS pages
        FROM ci_signal_evidence mine
        JOIN ci_signals s ON s.id = mine.signal_id AND s.state IN ('accepted','edited')
        JOIN ci_signal_evidence other ON other.signal_id = s.id
        WHERE mine.evidence_id = ? GROUP BY s.id)
    `).bind(evidenceId).first<Row>();
    return Math.max(1, num(row?.pages));
  }

  /** Counts of accepted signals by company and the claim types they cover (readiness inputs). */
  async listAcceptedSignalsForReadiness(companyId?: string) {
    const result = await this.db.prepare(`
      SELECT s.id, s.company_id AS companyId, s.claim_type AS claimType FROM ci_signals s
      JOIN ci_companies c ON c.id = s.company_id AND c.status = 'active'
      WHERE s.state IN ('accepted','edited') ${companyId ? "AND s.company_id = ?" : ""}
    `).bind(...(companyId ? [companyId] : [])).all<Row>();
    return result.results.map((row) => ({ id: String(row.id), companyId: String(row.companyId), claimType: num(row.claimType) as 1 | 2 | 3 | 4 }));
  }

  // --- Buying stage ----------------------------------------------------------------
  async saveEvidenceStage(record: EvidenceStageRecord) {
    await this.db.prepare(`
      INSERT INTO ci_evidence_stage (
        evidence_id, prior_slug, prior_rule, prior_confidence, prior_version, ai_slug, ai_confidence, ai_excerpt,
        effective_slug, effective_confidence, agreement, operation_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(evidence_id) DO UPDATE SET
        prior_slug = excluded.prior_slug, prior_rule = excluded.prior_rule,
        prior_confidence = excluded.prior_confidence, prior_version = excluded.prior_version,
        ai_slug = COALESCE(excluded.ai_slug, ci_evidence_stage.ai_slug),
        ai_confidence = CASE WHEN excluded.ai_slug IS NULL THEN ci_evidence_stage.ai_confidence ELSE excluded.ai_confidence END,
        ai_excerpt = CASE WHEN excluded.ai_slug IS NULL THEN ci_evidence_stage.ai_excerpt ELSE excluded.ai_excerpt END,
        effective_slug = excluded.effective_slug, effective_confidence = excluded.effective_confidence,
        agreement = excluded.agreement, operation_id = excluded.operation_id, updated_at = excluded.updated_at
    `).bind(
      record.evidenceId, record.priorSlug, record.priorRule, record.priorConfidence, record.priorVersion,
      record.aiSlug, record.aiConfidence, record.aiExcerpt, record.effectiveSlug, record.effectiveConfidence,
      record.agreement, record.operationId, record.createdAt, record.updatedAt,
    ).run();
  }

  async getEvidenceStageRecord(evidenceId: string): Promise<EvidenceStageRecord | null> {
    const row = await this.db.prepare(`
      SELECT evidence_id AS evidenceId, prior_slug AS priorSlug, prior_rule AS priorRule, prior_confidence AS priorConfidence,
        prior_version AS priorVersion, ai_slug AS aiSlug, ai_confidence AS aiConfidence, ai_excerpt AS aiExcerpt,
        effective_slug AS effectiveSlug, effective_confidence AS effectiveConfidence, agreement,
        operation_id AS operationId, created_at AS createdAt, updated_at AS updatedAt
      FROM ci_evidence_stage WHERE evidence_id = ?
    `).bind(evidenceId).first<Row>();
    if (!row) return null;
    return {
      evidenceId: String(row.evidenceId), priorSlug: text(row.priorSlug), priorRule: text(row.priorRule),
      priorConfidence: row.priorConfidence == null ? null : num(row.priorConfidence), priorVersion: text(row.priorVersion),
      aiSlug: text(row.aiSlug), aiConfidence: row.aiConfidence == null ? null : num(row.aiConfidence), aiExcerpt: text(row.aiExcerpt),
      effectiveSlug: text(row.effectiveSlug), effectiveConfidence: row.effectiveConfidence == null ? null : num(row.effectiveConfidence),
      agreement: text(row.agreement) as EvidenceStageRecord["agreement"], operationId: text(row.operationId),
      createdAt: String(row.createdAt), updatedAt: String(row.updatedAt),
    };
  }

  /** The buying-stage classification row an evidence item holds right now. */
  async currentStageClassification(evidenceId: string) {
    const row = await this.db.prepare(`
      SELECT t.slug, ec.confidence, ec.classification_source AS source, ec.corrected
      FROM ci_evidence_classifications ec JOIN ci_taxonomy_terms t ON t.id = ec.term_id
      WHERE ec.evidence_id = ? AND t.dimension = 'buying_stage'
      ORDER BY ec.corrected DESC, ec.confidence DESC LIMIT 1
    `).bind(evidenceId).first<Row>();
    return row ? { slug: String(row.slug), confidence: num(row.confidence), source: String(row.source), corrected: Boolean(num(row.corrected)) } : null;
  }

  async getEvidenceStageView(evidenceId: string): Promise<EvidenceStageView | null> {
    const [record, current] = await Promise.all([this.getEvidenceStageRecord(evidenceId), this.currentStageClassification(evidenceId)]);
    if (!record && !current) return null;
    const base: EvidenceStageRecord = record ?? {
      evidenceId, priorSlug: null, priorRule: null, priorConfidence: null, priorVersion: null, aiSlug: null, aiConfidence: null,
      aiExcerpt: null, effectiveSlug: null, effectiveConfidence: null, agreement: null, operationId: null, createdAt: "", updatedAt: "",
    };
    return {
      ...base,
      currentSlug: current?.slug ?? null,
      currentConfidence: current?.confidence ?? null,
      currentSource: current?.source ?? null,
      corrected: current?.corrected ?? false,
    };
  }

  /**
   * Writes the pipeline's stage classification (prior and/or AI). A user correction is
   * never overwritten by a re-run; the stage record still updates so both results stay visible.
   */
  async writeStageClassification(
    evidenceId: string,
    resolved: { slug: string; confidence: number; source: "stage_prior" | "stage_ai" } | null,
    id: () => string,
    now: string,
  ) {
    const existing = await this.currentStageClassification(evidenceId);
    if (existing?.corrected) return { written: false as const };
    const statements: D1PreparedStatement[] = [this.db.prepare(`
      DELETE FROM ci_evidence_classifications WHERE evidence_id = ? AND corrected = 0 AND term_id IN (
        SELECT id FROM ci_taxonomy_terms WHERE dimension = 'buying_stage')
    `).bind(evidenceId)];
    if (resolved) {
      statements.push(this.db.prepare(`
        INSERT OR IGNORE INTO ci_evidence_classifications (id, evidence_id, term_id, classification_source, confidence, corrected, created_at)
        SELECT ?, ?, id, ?, ?, 0, ? FROM ci_taxonomy_terms WHERE slug = ? AND dimension = 'buying_stage' AND active = 1
      `).bind(id(), evidenceId, resolved.source, resolved.confidence, now, resolved.slug));
    }
    await this.db.batch(statements);
    return { written: true as const };
  }

  /**
   * User stage correction: replaces the buying-stage classification only. Evidence, the
   * stored prior and the stored AI result stay as they were; the caller writes feedback.
   */
  async correctBuyingStage(evidenceId: string, slug: string | null, id: () => string, now: string) {
    const statements: D1PreparedStatement[] = [this.db.prepare(`
      DELETE FROM ci_evidence_classifications WHERE evidence_id = ? AND term_id IN (
        SELECT id FROM ci_taxonomy_terms WHERE dimension = 'buying_stage')
    `).bind(evidenceId)];
    if (slug) {
      statements.push(this.db.prepare(`
        INSERT INTO ci_evidence_classifications (id, evidence_id, term_id, classification_source, confidence, corrected, created_at)
        SELECT ?, ?, id, ?, 1, 1, ? FROM ci_taxonomy_terms WHERE slug = ? AND dimension = 'buying_stage' AND active = 1
      `).bind(id(), evidenceId, `user:${now}`, now, slug));
    }
    await this.db.batch(statements);
  }

  async funnelCoverage(companyId: string): Promise<FunnelCoverage> {
    const [totals, stages] = await Promise.all([
      this.db.prepare(`
        SELECT COUNT(*) AS total FROM ci_evidence e
        WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
      `).bind(companyId).first<Row>(),
      this.db.prepare(`
        SELECT t.slug, COUNT(DISTINCT e.id) AS count
        FROM ci_evidence e
        JOIN ci_evidence_classifications ec ON ec.evidence_id = e.id
        JOIN ci_taxonomy_terms t ON t.id = ec.term_id AND t.dimension = 'buying_stage'
        WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        GROUP BY t.slug
      `).bind(companyId).all<Row>(),
    ]);
    const counts = new Map(stages.results.map((row) => [String(row.slug), num(row.count)]));
    const stageRows = CI_BUYING_STAGES.map(([slug, label]) => ({ slug, label, count: counts.get(slug) ?? 0 }));
    const classified = stageRows.reduce((sum, stage) => sum + stage.count, 0);
    const total = num(totals?.total);
    return { total, classified, unclassified: Math.max(0, total - classified), stages: stageRows };
  }

  /**
   * Inputs for the Context timeline's signal and stage layers. A signal is placed at the date of
   * the earliest evidence it cites (it has no date of its own); stages come from the current
   * classification of each evidence item, dated by the evidence. Read-only.
   */
  async listTimelineLayers(companyIds: string[]): Promise<{ signals: TimelineSignalItem[]; stageItems: TimelineStageItem[] }> {
    if (!companyIds.length) return { signals: [], stageItems: [] };
    const ids = JSON.stringify(companyIds);
    const [signals, stages] = await Promise.all([
      this.db.prepare(`
        SELECT s.id, s.company_id AS companyId, s.statement, s.claim_type AS claimType,
          MIN(COALESCE(e.published_at, e.retrieved_at)) AS date, COUNT(DISTINCT se.evidence_id) AS occurrenceCount
        FROM ci_signals s
        JOIN ci_signal_evidence se ON se.signal_id = s.id
        JOIN ci_evidence e ON e.id = se.evidence_id
        WHERE s.state IN ('accepted','edited') AND s.company_id IN (SELECT value FROM json_each(?))
        GROUP BY s.id ORDER BY date, s.id LIMIT 500
      `).bind(ids).all<Row>(),
      this.db.prepare(`
        SELECT e.id AS evidenceId, e.company_id AS companyId, COALESCE(e.published_at, e.retrieved_at) AS date, t.slug AS stage
        FROM ci_evidence e
        JOIN ci_evidence_classifications ec ON ec.evidence_id = e.id
        JOIN ci_taxonomy_terms t ON t.id = ec.term_id AND t.dimension = 'buying_stage'
        WHERE e.company_id IN (SELECT value FROM json_each(?)) AND e.duplicate_of_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        ORDER BY date, e.id LIMIT 5000
      `).bind(ids).all<Row>(),
    ]);
    return {
      signals: signals.results.filter((row) => text(row.date)).map((row) => ({
        id: String(row.id), companyId: String(row.companyId), statement: String(row.statement), date: String(row.date),
        occurrenceCount: num(row.occurrenceCount), claimType: num(row.claimType) as 1 | 2 | 3 | 4,
      })),
      stageItems: stages.results.filter((row) => text(row.date)).map((row) => ({
        evidenceId: String(row.evidenceId), companyId: String(row.companyId), date: String(row.date), stage: String(row.stage),
      })),
    };
  }

  /**
   * Every occurrence of a company's accepted signals with the dates of the cited version and
   * whether the newest capture of the same page (company and canonical URL, so evidence without a source row
   * is included) still contains the quoted text. Read-only.
   */
  async listSignalOccurrences(companyId: string): Promise<Map<string, SignalOccurrence[]>> {
    const result = await this.db.prepare(`
      SELECT se.signal_id AS signalId, se.evidence_id AS evidenceId, e.published_at AS publishedAt, e.retrieved_at AS retrievedAt,
        n.id AS newestId, n.retrieved_at AS newestRetrievedAt,
        CASE WHEN n.id IS NULL OR n.id = e.id THEN NULL
          WHEN length(trim(se.excerpt)) < 8 THEN -1
          WHEN instr(lower(n.normalized_content), lower(se.excerpt)) > 0 THEN 1 ELSE 0 END AS stillThere
      FROM ci_signal_evidence se
      JOIN ci_signals s ON s.id = se.signal_id AND s.state IN ('accepted','edited') AND s.company_id = ?
      JOIN ci_evidence e ON e.id = se.evidence_id
      LEFT JOIN ci_evidence n ON e.canonical_url IS NOT NULL AND n.id = (
        SELECT x.id FROM ci_evidence x WHERE x.company_id = e.company_id AND x.canonical_url = e.canonical_url
        ORDER BY x.retrieved_at DESC, x.version_number DESC, x.id DESC LIMIT 1)
    `).bind(companyId).all<Row>();
    const bySignal = new Map<string, SignalOccurrence[]>();
    for (const row of result.results) {
      const stillThere = row.stillThere === null ? null : num(row.stillThere);
      const presence: SignalPresence = row.newestId === null || row.newestId === undefined
        ? "unknown" // no source to compare with
        : String(row.newestId) === String(row.evidenceId) ? "latest"
        : stillThere === 1 ? "still_present" : stillThere === 0 ? "gone" : "unknown";
      const occurrence: SignalOccurrence = {
        evidenceId: String(row.evidenceId), publishedAt: text(row.publishedAt) || null, retrievedAt: String(row.retrievedAt), presence,
        confirmedAt: presence === "latest" ? String(row.retrievedAt) : presence === "still_present" ? String(row.newestRetrievedAt) : null,
      };
      bySignal.set(String(row.signalId), [...(bySignal.get(String(row.signalId)) ?? []), occurrence]);
    }
    return bySignal;
  }

  /**
   * Earliest publication date per company and taxonomy topic over accepted signals. Signals whose
   * evidence has no publication date are left out: a first fetch is not when something was said.
   */
  async listTopicDates(companyIds: string[]): Promise<Array<{ companyId: string; topic: string; publishedAt: string }>> {
    if (!companyIds.length) return [];
    const { results } = await this.db.prepare(`
      SELECT s.company_id AS companyId, r.value AS topic, MIN(COALESCE(e.published_at, pd.published_on)) AS publishedAt
      FROM ci_signals s
      JOIN ci_signal_relations r ON r.signal_id = s.id AND r.relation_type = 'taxonomy_term'
      JOIN ci_signal_evidence se ON se.signal_id = s.id
      JOIN ci_evidence e ON e.id = se.evidence_id
      LEFT JOIN ci_evidence_dates pd ON pd.evidence_id = e.id
      WHERE COALESCE(e.published_at, pd.published_on) IS NOT NULL AND s.state IN ('accepted','edited') AND s.company_id IN (SELECT value FROM json_each(?))
      GROUP BY s.company_id, r.value
    `).bind(JSON.stringify(companyIds)).all<Row>();
    return results.map((row) => ({ companyId: String(row.companyId), topic: String(row.topic), publishedAt: String(row.publishedAt) }));
  }

  /** Feedback events for the aggregation report, newest first. Read-only. */
  async listFeedbackEvents(options: { limit?: number } = {}): Promise<CiFeedbackRecord[]> {
    const result = await this.db.prepare(`
      SELECT id, entity_type AS entityType, entity_id AS entityId, task_id AS taskId, outcome, helpful, comment,
        decision, reason, policy_versions_json AS policyVersionsJson, pattern_json AS patternJson, created_at AS createdAt
      FROM ci_feedback WHERE decision IS NOT NULL ORDER BY created_at DESC, id LIMIT ?
    `).bind(Math.min(20_000, Math.max(1, options.limit ?? 5_000))).all<Row>();
    const parse = <T,>(value: unknown, fallback: T): T => {
      try { return typeof value === "string" ? JSON.parse(value) as T : fallback; } catch { return fallback; }
    };
    return result.results.map((row) => ({
      id: String(row.id), entityType: String(row.entityType), entityId: String(row.entityId), taskId: text(row.taskId),
      outcome: String(row.outcome), helpful: row.helpful == null ? null : Boolean(num(row.helpful)), comment: text(row.comment),
      decision: String(row.decision) as CiFeedbackRecord["decision"], reason: text(row.reason),
      policyVersions: parse(row.policyVersionsJson, {} as CiFeedbackRecord["policyVersions"]),
      pattern: parse(row.patternJson, {} as CiFeedbackRecord["pattern"]),
      createdAt: String(row.createdAt),
    }));
  }
}
