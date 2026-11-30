import { perWorkspace } from "../workspace/server";
import { ERROR_PAGE_SQL } from "./capture-quality";
import type { CiEvent, CiEventCitation, CiEventDate, CiEventInsert, CiEventState, CiEventType } from "./events";
import type { CiEventLink, CiEventLinkRelation } from "./event-links";
import { getCiRepository } from "./repository";

/**
 * Storage for events and trends (migration 0030). Kept out of repository.ts, which is
 * already large; it shares the same D1 binding. Events are append-only: the only
 * updates are a review decision on a proposed row. Corrections are new rows.
 */

type Row = Record<string, unknown>;
const str = (value: unknown) => (value == null ? null : String(value));

export interface CiTrendCitation {
  eventId: string | null;
  signalId: string | null;
}

export interface CiTrend {
  id: string;
  companyId: string | null;
  companyName: string | null;
  statement: string;
  confidence: number;
  state: CiEventState;
  policyVersion: string;
  operationId: string | null;
  taskId: string | null;
  rejectionReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
  citations: CiTrendCitation[];
}

export interface ListEventsOptions {
  companyIds?: string[];
  /** Inclusive ISO date bounds on event_date. */
  from?: string;
  to?: string;
  states?: CiEventState[];
  types?: CiEventType[];
  includeArchived?: boolean;
  includeSuperseded?: boolean;
  operationId?: string;
  ids?: string[];
  evidenceId?: string;
}

const EVENT_SELECT = `
  SELECT e.id, e.company_id AS companyId, c.name AS companyName, c.category AS companyCategory,
    c.is_self AS companyIsSelf, c.status AS companyStatus,
    e.event_date AS eventDate, e.date_precision AS datePrecision, e.event_type AS eventType,
    e.appearance_role AS appearanceRole, e.description, e.context, e.state, e.origin,
    e.manual_note AS manualNote, e.source_url AS sourceUrl, e.confidence, e.rationale,
    e.supersedes_id AS supersedesId, e.relation, e.related_event_id AS relatedEventId,
    (SELECT s.id FROM ci_events s WHERE s.supersedes_id = e.id ORDER BY s.created_at DESC, s.id LIMIT 1) AS supersededById,
    e.operation_id AS operationId, e.task_id AS taskId, e.schema_version AS schemaVersion,
    e.rejection_reason AS rejectionReason, e.created_at AS createdAt, e.reviewed_at AS reviewedAt
  FROM ci_events e
  JOIN ci_companies c ON c.id = e.company_id
`;

function placeholders(values: unknown[]) {
  return values.map(() => "?").join(", ");
}

function mapEvent(row: Row, citations: CiEventCitation[], dates: CiEventDate[] = []): CiEvent {
  return {
    id: String(row.id),
    companyId: String(row.companyId),
    companyName: String(row.companyName),
    companyCategory: row.companyCategory === "industry_governance" ? "industry_governance" : "competitor",
    companyIsSelf: Boolean(row.companyIsSelf),
    companyArchived: row.companyStatus === "archived",
    eventDate: String(row.eventDate),
    datePrecision: row.datePrecision === "month" ? "month" : "day",
    eventType: String(row.eventType) as CiEventType,
    appearanceRole: str(row.appearanceRole) as CiEvent["appearanceRole"],
    description: String(row.description),
    context: str(row.context),
    state: String(row.state) as CiEventState,
    origin: row.origin === "manual" ? "manual" : "extracted",
    manualNote: str(row.manualNote),
    sourceUrl: str(row.sourceUrl),
    confidence: row.confidence == null ? null : Number(row.confidence),
    rationale: str(row.rationale),
    supersedesId: str(row.supersedesId),
    supersededById: str(row.supersededById),
    relation: row.relation === "update" ? "update" : row.relation === "new" ? "new" : null,
    relatedEventId: str(row.relatedEventId),
    operationId: str(row.operationId),
    taskId: str(row.taskId),
    schemaVersion: str(row.schemaVersion),
    rejectionReason: str(row.rejectionReason),
    createdAt: String(row.createdAt),
    reviewedAt: str(row.reviewedAt),
    citations,
    dates,
  };
}

export class D1EventRepository {
  constructor(readonly db: D1Database) {}

  async listEvents(options: ListEventsOptions = {}): Promise<CiEvent[]> {
    const where: string[] = [];
    const values: unknown[] = [];
    if (options.evidenceId) {
      where.push("EXISTS (SELECT 1 FROM ci_event_evidence se WHERE se.event_id = e.id AND se.evidence_id = ?)");
      values.push(options.evidenceId);
    }
    if (options.companyIds) {
      if (!options.companyIds.length) return [];
      where.push(`e.company_id IN (${placeholders(options.companyIds)})`);
      values.push(...options.companyIds);
    }
    if (options.ids) {
      if (!options.ids.length) return [];
      where.push(`e.id IN (${placeholders(options.ids)})`);
      values.push(...options.ids);
    }
    if (options.from) { where.push("e.event_date >= ?"); values.push(options.from); }
    if (options.to) { where.push("e.event_date <= ?"); values.push(options.to); }
    if (options.states?.length) { where.push(`e.state IN (${placeholders(options.states)})`); values.push(...options.states); }
    if (options.types?.length) { where.push(`e.event_type IN (${placeholders(options.types)})`); values.push(...options.types); }
    if (options.operationId) { where.push("e.operation_id = ?"); values.push(options.operationId); }
    if (!options.includeArchived) where.push("c.status = 'active'");
    if (!options.includeSuperseded) where.push("NOT EXISTS (SELECT 1 FROM ci_events s WHERE s.supersedes_id = e.id)");
    const result = await this.db.prepare(`
      ${EVENT_SELECT}
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY e.event_date, e.created_at, e.id
    `).bind(...values).all<Row>();
    const ids = result.results.map((row) => String(row.id));
    const [citations, dates] = await Promise.all([this.listCitations(ids), this.listDates(ids)]);
    return result.results.map((row) => mapEvent(row, citations.get(String(row.id)) ?? [], dates.get(String(row.id)) ?? []));
  }

  private async listDates(eventIds: string[]) {
    const map = new Map<string, CiEventDate[]>();
    for (let index = 0; index < eventIds.length; index += 80) {
      const slice = eventIds.slice(index, index + 80);
      const result = await this.db.prepare(`
        SELECT event_id AS eventId, label, date, date_precision AS datePrecision
        FROM ci_event_dates WHERE event_id IN (${placeholders(slice)})
        ORDER BY position, date, label
      `).bind(...slice).all<Row>();
      for (const row of result.results) {
        const list = map.get(String(row.eventId)) ?? [];
        list.push({ label: String(row.label), date: String(row.date), datePrecision: row.datePrecision === "month" ? "month" : "day" });
        map.set(String(row.eventId), list);
      }
    }
    return map;
  }

  /** Ids of this event and every version it replaced: links made on an earlier version still belong to it. */
  async versionIds(id: string): Promise<string[]> {
    return (await this.getSupersessionChain(id)).map((version) => version.id);
  }

  /** The newest version of an event, following corrections. */
  async currentVersion(id: string): Promise<CiEvent | null> {
    let event = await this.getEvent(id);
    for (let hops = 0; event?.supersededById && hops < 50; hops += 1) event = await this.getEvent(event.supersededById);
    return event;
  }

  /** Verified links of one event, each resolved to the current version of the event on the other side. */
  async listLinks(eventId: string): Promise<CiEventLink[]> {
    const ids = await this.versionIds(eventId);
    if (!ids.length) return [];
    const rows = await this.db.prepare(`
      SELECT id, event_id AS eventId, linked_event_id AS linkedEventId, relation, note, verified_at AS verifiedAt
      FROM ci_event_links WHERE event_id IN (${placeholders(ids)}) OR linked_event_id IN (${placeholders(ids)})
      ORDER BY verified_at, id
    `).bind(...ids, ...ids).all<Row>();
    const own = new Set(ids);
    const links: CiEventLink[] = [];
    for (const row of rows.results) {
      const otherId = own.has(String(row.eventId)) ? String(row.linkedEventId) : String(row.eventId);
      const other = await this.currentVersion(otherId);
      if (!other || other.state === "rejected") continue;
      links.push({ id: String(row.id), relation: row.relation === "vendor_response" ? "vendor_response" : "related", note: str(row.note), verifiedAt: String(row.verifiedAt), event: other });
    }
    return links;
  }

  /** Stores a verified link. Returns false when the pair is already linked. */
  async addLink(link: { id: string; eventId: string; linkedEventId: string; relation: CiEventLinkRelation; note: string | null; verifiedAt: string }) {
    const [a, b] = await Promise.all([this.versionIds(link.eventId), this.versionIds(link.linkedEventId)]);
    const existing = await this.db.prepare(`
      SELECT 1 FROM ci_event_links
      WHERE (event_id IN (${placeholders(a)}) AND linked_event_id IN (${placeholders(b)}))
         OR (event_id IN (${placeholders(b)}) AND linked_event_id IN (${placeholders(a)})) LIMIT 1
    `).bind(...a, ...b, ...b, ...a).first();
    if (existing) return false;
    await this.db.prepare(`
      INSERT INTO ci_event_links (id, event_id, linked_event_id, relation, note, verified_at) VALUES (?, ?, ?, ?, ?, ?)
    `).bind(link.id, link.eventId, link.linkedEventId, link.relation, link.note, link.verifiedAt).run();
    return true;
  }

  /** Removes a link by id; it must belong to the given event (any version). */
  async removeLink(eventId: string, linkId: string) {
    const ids = await this.versionIds(eventId);
    if (!ids.length) return false;
    const result = await this.db.prepare(`
      DELETE FROM ci_event_links WHERE id = ? AND (event_id IN (${placeholders(ids)}) OR linked_event_id IN (${placeholders(ids)}))
    `).bind(linkId, ...ids, ...ids).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async getEvent(id: string) {
    return (await this.listEvents({ ids: [id], includeArchived: true, includeSuperseded: true }))[0] ?? null;
  }

  /** The event and everything it replaced, newest first, following supersedes_id. */
  async getSupersessionChain(id: string): Promise<CiEvent[]> {
    const chain: CiEvent[] = [];
    const seen = new Set<string>();
    let cursor: string | null = id;
    while (cursor && !seen.has(cursor) && chain.length < 50) {
      seen.add(cursor);
      const event = await this.getEvent(cursor);
      if (!event) break;
      chain.push(event);
      cursor = event.supersedesId;
    }
    return chain;
  }

  private async listCitations(eventIds: string[]) {
    const map = new Map<string, CiEventCitation[]>();
    for (let index = 0; index < eventIds.length; index += 80) {
      const slice = eventIds.slice(index, index + 80);
      const result = await this.db.prepare(`
        SELECT ee.event_id AS eventId, ee.evidence_id AS evidenceId, ee.excerpt, ee.evidence_span_id AS evidenceSpanId,
          ev.title AS evidenceTitle, COALESCE(ev.canonical_url, ev.original_url) AS sourceUrl,
          ev.published_at AS publishedAt, ev.retrieved_at AS retrievedAt
        FROM ci_event_evidence ee
        LEFT JOIN ci_evidence ev ON ev.id = ee.evidence_id
        WHERE ee.event_id IN (${placeholders(slice)})
        ORDER BY ee.created_at, ee.evidence_id
      `).bind(...slice).all<Row>();
      for (const row of result.results) {
        const list = map.get(String(row.eventId)) ?? [];
        list.push({
          evidenceId: String(row.evidenceId),
          excerpt: String(row.excerpt),
          evidenceSpanId: str(row.evidenceSpanId),
          evidenceTitle: str(row.evidenceTitle),
          sourceUrl: str(row.sourceUrl),
          publishedAt: str(row.publishedAt),
          retrievedAt: str(row.retrievedAt),
        });
        map.set(String(row.eventId), list);
      }
    }
    return map;
  }

  private insertStatements(event: CiEventInsert, deduplicate = false, reviewOf?: string) {
    return [
      this.db.prepare(`
        INSERT INTO ci_events (
          id, company_id, event_date, date_precision, event_type, appearance_role, description,
          context, state, origin, manual_note, source_url, confidence, rationale, supersedes_id,
          operation_id, task_id, schema_version, rejection_reason, created_at, reviewed_at,
          claim_key, relation, related_event_id
        ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        ${deduplicate ? `WHERE NOT EXISTS (
          SELECT 1 FROM ci_events existing WHERE existing.company_id = ?
            AND existing.event_type = ? AND existing.event_date = ? AND existing.date_precision = ?
            AND (? IS NULL OR existing.claim_key IS NULL OR existing.claim_key = ?)
            AND existing.state IN ('accepted', 'proposed')
            AND NOT EXISTS (SELECT 1 FROM ci_events replacement WHERE replacement.supersedes_id = existing.id)
        )` : ""}
        ${reviewOf ? "WHERE EXISTS (SELECT 1 FROM ci_events WHERE id = ? AND state = 'proposed')" : ""}
      `).bind(
        event.id, event.companyId, event.eventDate, event.datePrecision, event.eventType, event.appearanceRole,
        event.description, event.context, event.state, event.origin, event.manualNote, event.sourceUrl,
        event.confidence, event.rationale, event.supersedesId, event.operationId, event.taskId,
        event.schemaVersion, event.rejectionReason, event.createdAt, event.reviewedAt,
        event.claimKey ?? null, event.relation ?? null, event.relatedEventId ?? null,
        ...(deduplicate ? [event.companyId, event.eventType, event.eventDate, event.datePrecision, event.claimKey ?? null, event.claimKey ?? null] : []),
        ...(reviewOf ? [reviewOf] : []),
      ),
      ...(event.dates ?? []).map((entry, position) => this.db.prepare(`
        INSERT OR IGNORE INTO ci_event_dates (id, event_id, label, date, date_precision, position, created_at)
        SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ci_events WHERE id = ?)
      `).bind(`${event.id}:${position}`, event.id, entry.label, entry.date, entry.datePrecision, position, event.createdAt, event.id)),
      ...event.citations.map((citation) => this.db.prepare(`
        INSERT OR IGNORE INTO ci_event_evidence (event_id, evidence_id, excerpt, evidence_span_id, created_at)
        SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ci_events WHERE id = ?)
      `).bind(event.id, citation.evidenceId, citation.excerpt, citation.evidenceSpanId, event.createdAt, event.id)),
    ];
  }

  /** Inserts events with their citations atomically. */
  async insertEvents(events: CiEventInsert[], options: { deduplicate?: boolean } = {}) {
    const statements = events.flatMap((event) => this.insertStatements(event, options.deduplicate));
    if (statements.length) await this.db.batch(statements);
  }

  /**
   * A correction: writes a new row pointing at the one it replaces. The old row is
   * untouched and stays in history; listings hide it because something supersedes it.
   */
  async supersedeEvent(previousId: string, replacement: CiEventInsert) {
    if (replacement.supersedesId !== previousId) throw new Error("A replacement must point at the event it supersedes.");
    await this.db.batch(this.insertStatements(replacement));
    return this.getEvent(replacement.id);
  }

  /** Editing a proposal must not accept its unedited row if saving the correction fails. */
  async acceptWithCorrection(previousId: string, replacement: CiEventInsert, reviewedAt: string) {
    if (replacement.supersedesId !== previousId || replacement.state !== "accepted") throw new Error("An accepted correction must point to its proposal.");
    const results = await this.db.batch([
      ...this.insertStatements(replacement, false, previousId),
      this.db.prepare("UPDATE ci_events SET state = 'accepted', reviewed_at = ? WHERE id = ? AND state = 'proposed'").bind(reviewedAt, previousId),
    ]);
    return Number(results[results.length - 1].meta?.changes ?? 0) > 0;
  }

  /** AI filing: accepted without a reviewer, so `reviewed_at` stays empty until someone decides. */
  async fileAutomatically(id: string) {
    const result = await this.db.prepare("UPDATE ci_events SET state = 'accepted' WHERE id = ? AND state = 'proposed'").bind(id).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async decideAutoFiled(id: string, decision: "confirm" | "reject", reviewedAt: string) {
    const result = await this.db.prepare(`
      UPDATE ci_events SET state = ?, rejection_reason = ?, reviewed_at = ?
      WHERE id = ? AND state = 'accepted' AND origin = 'extracted' AND reviewed_at IS NULL
    `).bind(decision === "confirm" ? "accepted" : "rejected", decision === "confirm" ? null : "auto_filed_rejected", reviewedAt, id).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  /** Review decision on a proposed event. Accepted or rejected rows are never changed again. */
  async reviewEvent(id: string, update: { state: "accepted" | "rejected"; rejectionReason?: string | null; reviewedAt: string }) {
    const result = await this.db.prepare(`
      UPDATE ci_events SET state = ?, rejection_reason = ?, reviewed_at = ?
      WHERE id = ? AND state = 'proposed'
    `).bind(update.state, update.rejectionReason ?? null, update.reviewedAt, id).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  /** Extraction runs that still have proposed events, as candidate sets for the review queue. */
  async listProposedEventOperations(companyId: string) {
    const result = await this.db.prepare(`
      SELECT DISTINCT e.operation_id AS operationId FROM ci_events e
      WHERE e.company_id = ? AND e.state = 'proposed' AND e.operation_id IS NOT NULL
    `).bind(companyId).all<Row>();
    return result.results.map((row) => String(row.operationId));
  }

  /** Every event of one company, all states, including superseded rows: the history list. */
  async listEventHistory(companyId: string) {
    return this.listEvents({ companyIds: [companyId], includeArchived: true, includeSuperseded: true });
  }

  // --- Trends -----------------------------------------------------------------

  async insertTrends(trends: Array<Omit<CiTrend, "companyName">>) {
    const statements = trends.flatMap((trend) => [
      this.db.prepare(`
        INSERT INTO ci_trends (id, company_id, statement, confidence, state, policy_version, operation_id, task_id, rejection_reason, created_at, reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(trend.id, trend.companyId, trend.statement, trend.confidence, trend.state, trend.policyVersion,
        trend.operationId, trend.taskId, trend.rejectionReason, trend.createdAt, trend.reviewedAt),
      ...trend.citations.map((citation) => this.db.prepare(`
        INSERT OR IGNORE INTO ci_trend_citations (trend_id, event_id, signal_id) VALUES (?, ?, ?)
      `).bind(trend.id, citation.eventId, citation.signalId)),
    ]);
    if (statements.length) await this.db.batch(statements);
  }

  async listTrends(options: { companyIds?: string[]; states?: CiEventState[]; includeArchived?: boolean } = {}): Promise<CiTrend[]> {
    const where: string[] = [];
    const values: unknown[] = [];
    if (options.companyIds) {
      if (!options.companyIds.length) return [];
      where.push(`(t.company_id IS NULL OR t.company_id IN (${placeholders(options.companyIds)}))`);
      values.push(...options.companyIds);
    }
    if (options.states?.length) { where.push(`t.state IN (${placeholders(options.states)})`); values.push(...options.states); }
    if (!options.includeArchived) where.push("(t.company_id IS NULL OR c.status = 'active')");
    const result = await this.db.prepare(`
      SELECT t.id, t.company_id AS companyId, c.name AS companyName, t.statement, t.confidence, t.state,
        t.policy_version AS policyVersion, t.operation_id AS operationId, t.task_id AS taskId,
        t.rejection_reason AS rejectionReason, t.created_at AS createdAt, t.reviewed_at AS reviewedAt
      FROM ci_trends t LEFT JOIN ci_companies c ON c.id = t.company_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY t.created_at DESC, t.id
    `).bind(...values).all<Row>();
    const ids = result.results.map((row) => String(row.id));
    const citations = new Map<string, CiTrendCitation[]>();
    if (ids.length) {
      const rows = await this.db.prepare(`
        SELECT trend_id AS trendId, event_id AS eventId, signal_id AS signalId FROM ci_trend_citations
        WHERE trend_id IN (${placeholders(ids)})
      `).bind(...ids).all<Row>();
      for (const row of rows.results) {
        const list = citations.get(String(row.trendId)) ?? [];
        list.push({ eventId: str(row.eventId), signalId: str(row.signalId) });
        citations.set(String(row.trendId), list);
      }
    }
    return result.results.map((row) => ({
      id: String(row.id),
      companyId: str(row.companyId),
      companyName: str(row.companyName),
      statement: String(row.statement),
      confidence: Number(row.confidence),
      state: String(row.state) as CiEventState,
      policyVersion: String(row.policyVersion),
      operationId: str(row.operationId),
      taskId: str(row.taskId),
      rejectionReason: str(row.rejectionReason),
      createdAt: String(row.createdAt),
      reviewedAt: str(row.reviewedAt),
      citations: citations.get(String(row.id)) ?? [],
    }));
  }

  async reviewTrend(id: string, update: { state: "accepted" | "rejected"; rejectionReason?: string | null; reviewedAt: string }) {
    const result = await this.db.prepare(`
      UPDATE ci_trends SET state = ?, rejection_reason = ?, reviewed_at = ? WHERE id = ? AND state = 'proposed'
    `).bind(update.state, update.rejectionReason ?? null, update.reviewedAt, id).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }
}

const repositoryCache = new Map<string, D1EventRepository>();

export function getEventRepository() {
  return perWorkspace(repositoryCache, () => new D1EventRepository(getCiRepository().db));
}

export interface EventEvidenceDocument {
  id: string;
  canonicalUrl: string;
  title: string;
  normalizedContent: string;
  publishedAt: string | null;
}

/** Evidence for one extraction run: live, non-duplicate, not dismissed; evidence not yet turned into an event first. */
export async function listEvidenceForEvents(db: D1Database, companyId: string, limit = 12): Promise<EventEvidenceDocument[]> {
  const result = await db.prepare(`
    SELECT e.id, e.title, COALESCE(e.canonical_url, e.original_url, '') AS canonicalUrl,
      e.normalized_content AS normalizedContent, e.published_at AS publishedAt
    FROM ci_evidence e
    WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
      AND NOT ${ERROR_PAGE_SQL}
    ORDER BY CASE WHEN EXISTS (
        SELECT 1 FROM ci_evidence_products p WHERE p.evidence_id = e.id AND p.product_type = 'event'
      ) THEN 1 ELSE 0 END,
      COALESCE(e.published_at, e.retrieved_at) DESC, e.id
    LIMIT ?
  `).bind(companyId, limit).all<Record<string, unknown>>();
  return result.results.map((row) => ({
    id: String(row.id),
    canonicalUrl: String(row.canonicalUrl),
    title: String(row.title),
    normalizedContent: String(row.normalizedContent ?? ""),
    publishedAt: row.publishedAt == null ? null : String(row.publishedAt),
  }));
}
