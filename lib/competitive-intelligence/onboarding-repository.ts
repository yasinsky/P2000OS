import type { CoverageManifestRow, CiManifestDecision } from "./coverage";
import type { CiCandidateCitation, CiCompetitorCandidateDraft, CiDiscoveryMethod } from "./competitor-discovery";
import { CI_DISCOVERY_METHODS, rankCandidates } from "./competitor-discovery";
import type { CiSourceClass } from "./types";

/**
 * Onboarding storage (migration 0033) plus the few onboarding-specific reads over
 * existing tables. Kept out of repository.ts on purpose (plan section 9: new code in
 * new files). Takes the D1 binding so tests can run it against a local database.
 */

type Row = Record<string, unknown>;

export type CiCandidateState = "suggested" | "added" | "ignored";

export interface CiCompetitorCandidate {
  id: string;
  name: string;
  normalizedDomain: string;
  websiteUrl: string;
  methods: CiDiscoveryMethod[];
  /** Corroboration: number of distinct discovery methods. */
  corroboration: number;
  occurrenceCount: number;
  citations: CiCandidateCitation[];
  state: CiCandidateState;
  companyId: string | null;
  operationId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface CiOnboardingCounts {
  selfCompanyId: string | null;
  selfCompanyName: string | null;
  monitoredSources: number;
  activeCompetitors: number;
  reviewedScans: number;
  scans: number;
  eventsTablePresent: boolean;
  timelineEvents: number;
}

export interface CiOnboardingStateRow {
  steps: Record<string, unknown>;
  completedAt: string | null;
  updatedAt: string;
}

function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function mapCandidate(row: Row): CiCompetitorCandidate {
  const methods = json<string[]>(row.methodsJson, [])
    .filter((method): method is CiDiscoveryMethod => (CI_DISCOVERY_METHODS as readonly string[]).includes(method));
  return {
    id: String(row.id),
    name: String(row.name),
    normalizedDomain: String(row.normalizedDomain),
    websiteUrl: String(row.websiteUrl),
    methods,
    corroboration: methods.length,
    occurrenceCount: Number(row.occurrenceCount ?? 0),
    citations: json<CiCandidateCitation[]>(row.citationsJson, []),
    state: String(row.state) as CiCandidateState,
    companyId: row.companyId == null ? null : String(row.companyId),
    operationId: row.operationId == null ? null : String(row.operationId),
    createdAt: String(row.createdAt),
    decidedAt: row.decidedAt == null ? null : String(row.decidedAt),
  };
}

const candidateSelect = `
  SELECT id, name, normalized_domain AS normalizedDomain, website_url AS websiteUrl,
    methods_json AS methodsJson, occurrence_count AS occurrenceCount,
    citations_json AS citationsJson, state, company_id AS companyId,
    operation_id AS operationId, created_at AS createdAt, decided_at AS decidedAt
  FROM ci_competitor_candidates`;

export class D1OnboardingRepository {
  constructor(private readonly db: D1Database) {}

  async tableExists(name: string) {
    const row = await this.db.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?",
    ).bind(name).first<Row>();
    return Number(row?.n ?? 0) > 0;
  }

  async listCompetitorCandidates(options: { states?: CiCandidateState[] } = {}) {
    const states = options.states?.length ? options.states : null;
    const result = await this.db.prepare(`
      ${candidateSelect}
      ${states ? `WHERE state IN (${states.map(() => "?").join(",")})` : ""}
      ORDER BY created_at, name
    `).bind(...(states ?? [])).all<Row>();
    return rankCandidates(result.results.map(mapCandidate));
  }

  async getCompetitorCandidate(id: string) {
    const row = await this.db.prepare(`${candidateSelect} WHERE id = ? LIMIT 1`).bind(id).first<Row>();
    return row ? mapCandidate(row) : null;
  }

  /**
   * Idempotent merge by normalized domain. Methods and citations are unions, the
   * occurrence count keeps the highest seen, and a person's decision (added, ignored)
   * is never undone. New suggestions stop at the cap; domains that already belong to
   * a tracked company are stored as added and linked instead of suggested.
   */
  async upsertCompetitorCandidates(
    drafts: CiCompetitorCandidateDraft[],
    context: {
      operationId: string | null;
      now: string;
      id: () => string;
      cap: number;
      companyByDomain: Map<string, string>;
    },
  ) {
    const existing = new Map((await this.listCompetitorCandidates()).map((candidate) => [candidate.normalizedDomain, candidate]));
    let suggested = [...existing.values()].filter((candidate) => candidate.state === "suggested").length;
    const summary = { inserted: 0, merged: 0, linkedToCompany: 0, skippedOverCap: 0 };
    const statements: D1PreparedStatement[] = [];
    for (const draft of drafts) {
      const companyId = context.companyByDomain.get(draft.normalizedDomain) ?? null;
      const previous = existing.get(draft.normalizedDomain);
      if (previous) {
        const methods = CI_DISCOVERY_METHODS.filter((method) => previous.methods.includes(method) || draft.methods.includes(method));
        const citations = [...new Map([...previous.citations, ...draft.citations].map((citation) => [citation.url, citation])).values()].slice(0, 12);
        const linkState = previous.state === "suggested" && companyId ? "added" : previous.state;
        statements.push(this.db.prepare(`
          UPDATE ci_competitor_candidates SET
            methods_json = ?, occurrence_count = MAX(occurrence_count, ?), citations_json = ?,
            state = ?, company_id = COALESCE(company_id, ?),
            decided_at = CASE WHEN state = 'suggested' AND ? = 'added' THEN ? ELSE decided_at END
          WHERE id = ?
        `).bind(JSON.stringify(methods), draft.occurrenceCount, JSON.stringify(citations), linkState, companyId, linkState, context.now, previous.id));
        summary.merged += 1;
        if (linkState === "added" && previous.state === "suggested") {
          summary.linkedToCompany += 1;
          suggested -= 1;
        }
        continue;
      }
      if (!companyId && suggested >= context.cap) {
        summary.skippedOverCap += 1;
        continue;
      }
      statements.push(this.db.prepare(`
        INSERT INTO ci_competitor_candidates (
          id, name, normalized_domain, website_url, methods_json, occurrence_count,
          citations_json, state, company_id, operation_id, created_at, decided_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(normalized_domain) DO NOTHING
      `).bind(
        context.id(),
        draft.name,
        draft.normalizedDomain,
        draft.websiteUrl,
        JSON.stringify(draft.methods),
        draft.occurrenceCount,
        JSON.stringify(draft.citations.slice(0, 12)),
        companyId ? "added" : "suggested",
        companyId,
        context.operationId,
        context.now,
        companyId ? context.now : null,
      ));
      summary.inserted += 1;
      if (companyId) summary.linkedToCompany += 1;
      else suggested += 1;
    }
    if (statements.length) await this.db.batch(statements);
    return summary;
  }

  async decideCompetitorCandidate(id: string, input: { state: CiCandidateState; companyId?: string | null; now: string }) {
    await this.db.prepare(`
      UPDATE ci_competitor_candidates
      SET state = ?, company_id = COALESCE(?, company_id), decided_at = ?
      WHERE id = ?
    `).bind(input.state, input.companyId ?? null, input.now, id).run();
    return this.getCompetitorCandidate(id);
  }

  /** Manifest rows of each company's most recent scan that has a manifest. */
  async listCoverageManifest(): Promise<CoverageManifestRow[]> {
    const result = await this.db.prepare(`
      WITH latest AS (
        SELECT id, company_id FROM (
          SELECT r.id, r.company_id,
            ROW_NUMBER() OVER (PARTITION BY r.company_id ORDER BY r.started_at DESC, r.id DESC) AS rn
          FROM ci_company_profile_scan_runs r
          WHERE EXISTS (SELECT 1 FROM ci_scan_manifest m WHERE m.scan_id = r.id)
        ) WHERE rn = 1
      )
      SELECT latest.company_id AS companyId, m.requested_url AS requestedUrl,
        m.final_url AS finalUrl, m.source_class AS sourceClass, m.access_mode AS accessMode,
        m.decision, m.collection_status AS collectionStatus, m.safe_error_code AS safeErrorCode
      FROM ci_scan_manifest m JOIN latest ON latest.id = m.scan_id
      ORDER BY latest.company_id, m.created_at, m.requested_url
    `).all<Row>();
    return result.results.map((row) => ({
      companyId: String(row.companyId),
      requestedUrl: String(row.requestedUrl),
      finalUrl: row.finalUrl == null ? null : String(row.finalUrl),
      sourceClass: String(row.sourceClass) as CiSourceClass,
      accessMode: String(row.accessMode) as CoverageManifestRow["accessMode"],
      decision: String(row.decision) as CiManifestDecision,
      collectionStatus: String(row.collectionStatus),
      safeErrorCode: row.safeErrorCode == null ? null : String(row.safeErrorCode),
    }));
  }

  /** Writes a person's decision onto every manifest row of one source class in the company's latest scan. */
  async setManifestDecisionForClass(companyId: string, sourceClass: CiSourceClass, decision: CiManifestDecision) {
    const result = await this.db.prepare(`
      UPDATE ci_scan_manifest SET decision = ?
      WHERE source_class = ? AND scan_id = (
        SELECT r.id FROM ci_company_profile_scan_runs r
        WHERE r.company_id = ? AND EXISTS (SELECT 1 FROM ci_scan_manifest m WHERE m.scan_id = r.id)
        ORDER BY r.started_at DESC, r.id DESC LIMIT 1
      )
    `).bind(decision, sourceClass, companyId).run();
    return Number(result.meta.changes ?? 0);
  }

  async getOnboardingCounts(): Promise<CiOnboardingCounts> {
    const [self, monitored, competitors, scans] = await Promise.all([
      this.db.prepare("SELECT id, name FROM ci_companies WHERE is_self = 1 AND status = 'active' LIMIT 1").first<Row>(),
      this.db.prepare(`
        SELECT COUNT(*) AS n FROM ci_sources s JOIN ci_companies c ON c.id = s.company_id
        WHERE c.status = 'active' AND c.category = 'competitor' AND s.enabled = 1 AND s.monitoring_state = 'monitor'
      `).first<Row>(),
      this.db.prepare("SELECT COUNT(*) AS n FROM ci_companies WHERE status = 'active' AND category = 'competitor' AND is_self = 0").first<Row>(),
      this.db.prepare(`
        SELECT COUNT(*) AS total,
          SUM(CASE WHEN r.review_outcome IS NOT NULL OR r.status = 'completed' THEN 1 ELSE 0 END) AS reviewed
        FROM ci_company_profile_scan_runs r JOIN ci_companies c ON c.id = r.company_id
        WHERE c.status = 'active' AND c.category = 'competitor'
      `).first<Row>(),
    ]);
    const eventsTablePresent = await this.tableExists("ci_events");
    let timelineEvents = 0;
    if (eventsTablePresent) {
      try {
        const row = await this.db.prepare("SELECT COUNT(*) AS n FROM ci_events WHERE state = 'accepted'").first<Row>();
        timelineEvents = Number(row?.n ?? 0);
      } catch {
        timelineEvents = 0;
      }
    }
    return {
      selfCompanyId: self ? String(self.id) : null,
      selfCompanyName: self ? String(self.name) : null,
      monitoredSources: Number(monitored?.n ?? 0),
      activeCompetitors: Number(competitors?.n ?? 0),
      reviewedScans: Number(scans?.reviewed ?? 0),
      scans: Number(scans?.total ?? 0),
      eventsTablePresent,
      timelineEvents,
    };
  }

  async getOnboardingState(): Promise<CiOnboardingStateRow | null> {
    const row = await this.db.prepare(
      "SELECT steps_json AS stepsJson, completed_at AS completedAt, updated_at AS updatedAt FROM ci_onboarding_state WHERE id = 1",
    ).first<Row>();
    return row ? {
      steps: json<Record<string, unknown>>(row.stepsJson, {}),
      completedAt: row.completedAt == null ? null : String(row.completedAt),
      updatedAt: String(row.updatedAt),
    } : null;
  }

  async saveOnboardingState(input: { steps: Record<string, unknown>; completedAt: string | null; now: string }) {
    await this.db.prepare(`
      INSERT INTO ci_onboarding_state (id, steps_json, completed_at, updated_at) VALUES (1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        steps_json = excluded.steps_json,
        completed_at = COALESCE(ci_onboarding_state.completed_at, excluded.completed_at),
        updated_at = excluded.updated_at
    `).bind(JSON.stringify(input.steps), input.completedAt, input.now).run();
  }
}
