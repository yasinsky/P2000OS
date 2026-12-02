import { tableExists } from "../../table-exists";
import {
  addDays, nextState, SNOOZE_DAYS,
  type DismissReason, type DiscoveryAction, type DiscoveryLane, type DiscoveryOrigin, type DiscoveryState,
} from "./lifecycle";

/** D1 persistence for discovery workstreams (migration 0067). ci_evidence is never written here. */

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : null);
const json = <T>(value: unknown, fallback: T): T => {
  try { return typeof value === "string" ? (JSON.parse(value) as T) : fallback; } catch { return fallback; }
};

export interface DiscoveryWorkstream {
  id: string;
  companyId: string;
  companyName: string | null;
  lane: DiscoveryLane;
  state: DiscoveryState;
  origin: DiscoveryOrigin;
  proposal: unknown[];
  chosen: unknown[];
  intakeTagId: string | null;
  expectedSenderDomains: string[];
  expiresAt: string | null;
  snoozedUntil: string | null;
  dismissedReason: DismissReason | null;
  operationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveryEvent {
  id: string;
  workstreamId: string;
  kind: string;
  fromState: DiscoveryState | null;
  toState: DiscoveryState | null;
  detail: Record<string, unknown>;
  occurredAt: string;
}

export class DiscoveryTransitionError extends Error {
  constructor(readonly from: DiscoveryState, readonly action: DiscoveryAction) {
    super(`A workstream that is ${from} cannot ${action}.`);
  }
}

const SELECT = `SELECT w.*, c.name AS company_name FROM ci_discovery_workstreams w LEFT JOIN ci_companies c ON c.id = w.company_id`;

const workstreamFrom = (row: Row): DiscoveryWorkstream => ({
  id: String(row.id), companyId: String(row.company_id), companyName: text(row.company_name),
  lane: row.lane as DiscoveryLane, state: row.state as DiscoveryState, origin: row.origin as DiscoveryOrigin,
  proposal: json<unknown[]>(row.proposal_json, []), chosen: json<unknown[]>(row.chosen_json, []),
  intakeTagId: text(row.intake_tag_id), expectedSenderDomains: json<string[]>(row.expected_sender_domains_json, []),
  expiresAt: text(row.expires_at), snoozedUntil: text(row.snoozed_until),
  dismissedReason: text(row.dismissed_reason) as DismissReason | null, operationId: text(row.operation_id),
  createdAt: String(row.created_at), updatedAt: String(row.updated_at),
});

/** Optional fields a transition may set at the same time. */
export interface TransitionInput {
  now: string;
  proposal?: unknown[];
  chosen?: unknown[];
  intakeTagId?: string | null;
  expectedSenderDomains?: string[];
  expiresAt?: string | null;
  dismissedReason?: DismissReason;
  operationId?: string | null;
  detail?: Record<string, unknown>;
}

export class D1DiscoveryRepository {
  constructor(private readonly db: D1Database) {}

  ready() {
    return tableExists(this.db, "ci_discovery_workstreams");
  }

  /** Companies whose name a person marked as shared with other organisations. Empty before that column exists. */
  async sharedNameCompanyIds(): Promise<Set<string>> {
    const rows = await this.db.prepare("SELECT id FROM ci_companies WHERE name_shared = 1").all<{ id: string }>().catch(() => ({ results: [] as Array<{ id: string }> }));
    return new Set(rows.results.map((row) => row.id));
  }

  async get(id: string): Promise<DiscoveryWorkstream | null> {
    const row = await this.db.prepare(`${SELECT} WHERE w.id = ?`).bind(id).first<Row>();
    return row ? workstreamFrom(row) : null;
  }

  async find(companyId: string, lane: DiscoveryLane): Promise<DiscoveryWorkstream | null> {
    const row = await this.db.prepare(`${SELECT} WHERE w.company_id = ? AND w.lane = ?`).bind(companyId, lane).first<Row>();
    return row ? workstreamFrom(row) : null;
  }

  /** Workstreams of active companies, newest activity first. */
  async list(filter: { states?: DiscoveryState[]; companyId?: string } = {}): Promise<DiscoveryWorkstream[]> {
    const where = ["(c.status IS NULL OR c.status = 'active')"];
    const params: unknown[] = [];
    if (filter.companyId) { where.push("w.company_id = ?"); params.push(filter.companyId); }
    if (filter.states?.length) { where.push(`w.state IN (${filter.states.map(() => "?").join(",")})`); params.push(...filter.states); }
    const { results } = await this.db.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY w.updated_at DESC`).bind(...params).all<Row>();
    return results.map(workstreamFrom);
  }

  async events(workstreamId: string): Promise<DiscoveryEvent[]> {
    const { results } = await this.db.prepare("SELECT * FROM ci_discovery_events WHERE workstream_id = ? ORDER BY occurred_at, id").bind(workstreamId).all<Row>();
    return results.map((row) => ({
      id: String(row.id), workstreamId: String(row.workstream_id), kind: String(row.kind),
      fromState: text(row.from_state) as DiscoveryState | null, toState: text(row.to_state) as DiscoveryState | null,
      detail: json<Record<string, unknown>>(row.detail_json, {}), occurredAt: String(row.occurred_at),
    }));
  }

  /** When an event of any of these kinds last happened, or null. */
  async lastEventAt(workstreamId: string, kinds: string[]): Promise<string | null> {
    const row = await this.db.prepare(`SELECT MAX(occurred_at) AS at FROM ci_discovery_events WHERE workstream_id = ? AND kind IN (${kinds.map(() => "?").join(",")})`).bind(workstreamId, ...kinds).first<Row>();
    return text(row?.at);
  }

  /** Detail of the most recent event of a kind, e.g. what a search found. */
  async latestDetail(workstreamId: string, kind: string): Promise<Record<string, unknown> | null> {
    const row = await this.db.prepare("SELECT detail_json FROM ci_discovery_events WHERE workstream_id = ? AND kind = ? ORDER BY occurred_at DESC, id DESC LIMIT 1").bind(workstreamId, kind).first<Row>();
    return row ? json<Record<string, unknown>>(row.detail_json, {}) : null;
  }

  /**
   * Starts a workstream, or returns the one that exists. The first run puts it in `proposed`;
   * a person's later decision is never overwritten by a second request for the same lane.
   */
  async ensure(input: { companyId: string; lane: DiscoveryLane; origin: DiscoveryOrigin; now: string; id?: string }): Promise<{ workstream: DiscoveryWorkstream; created: boolean }> {
    const existing = await this.find(input.companyId, input.lane);
    if (existing) return { workstream: existing, created: false };
    const id = input.id ?? crypto.randomUUID();
    await this.db.batch([
      this.db.prepare(`INSERT OR IGNORE INTO ci_discovery_workstreams (id, company_id, lane, state, origin, created_at, updated_at)
        VALUES (?, ?, ?, 'proposed', ?, ?, ?)`).bind(id, input.companyId, input.lane, input.origin, input.now, input.now),
      this.db.prepare(`INSERT INTO ci_discovery_events (id, workstream_id, kind, from_state, to_state, detail_json, occurred_at)
        SELECT ?, id, 'started', NULL, 'proposed', ?, ? FROM ci_discovery_workstreams WHERE id = ?`)
        .bind(crypto.randomUUID(), JSON.stringify({ origin: input.origin }), input.now, id),
    ]);
    const workstream = (await this.find(input.companyId, input.lane))!;
    return { workstream, created: workstream.id === id };
  }

  /**
   * Applies one action. The update is guarded by the state it was read in, so two people acting at once
   * cannot both win: the second gets a transition error instead of overwriting the first.
   */
  async transition(id: string, action: DiscoveryAction, input: TransitionInput): Promise<DiscoveryWorkstream> {
    const current = await this.get(id);
    if (!current) throw new DiscoveryTransitionError("proposed", action);
    const to = nextState(current.state, action);
    if (!to) throw new DiscoveryTransitionError(current.state, action);
    const snoozedUntil = action === "snooze" ? addDays(input.now, SNOOZE_DAYS) : null;
    const dismissedReason = action === "dismiss" ? (input.dismissedReason ?? "excluded_by_user") : null;
    const results = await this.db.batch([
      this.db.prepare(`UPDATE ci_discovery_workstreams SET
          state = ?, updated_at = ?, snoozed_until = ?, dismissed_reason = ?,
          proposal_json = ?, chosen_json = ?, intake_tag_id = ?, expected_sender_domains_json = ?, expires_at = ?, operation_id = ?
        WHERE id = ? AND state = ?`).bind(
        to, input.now, snoozedUntil, dismissedReason,
        JSON.stringify(input.proposal ?? current.proposal), JSON.stringify(input.chosen ?? current.chosen),
        input.intakeTagId === undefined ? current.intakeTagId : input.intakeTagId,
        JSON.stringify(input.expectedSenderDomains ?? current.expectedSenderDomains),
        input.expiresAt === undefined ? current.expiresAt : input.expiresAt,
        input.operationId === undefined ? current.operationId : input.operationId,
        id, current.state),
      this.db.prepare(`INSERT INTO ci_discovery_events (id, workstream_id, kind, from_state, to_state, detail_json, occurred_at)
        SELECT ?, id, ?, ?, ?, ?, ? FROM ci_discovery_workstreams WHERE id = ? AND state = ? AND updated_at = ?`)
        .bind(crypto.randomUUID(), action, current.state, to, JSON.stringify(input.detail ?? {}), input.now, id, to, input.now),
    ]);
    if (!results[0]?.meta?.changes) throw new DiscoveryTransitionError(current.state, action);
    return (await this.get(id))!;
  }

  /**
   * Records something that happened without changing the state: a kit started, mail processed, a file saved.
   * Fields passed are updated in the same write, and the event keeps the state it happened in.
   */
  async annotate(id: string, input: { kind: string; now: string; detail?: Record<string, unknown>; chosen?: unknown[]; intakeTagId?: string | null; expiresAt?: string | null }): Promise<DiscoveryWorkstream> {
    const current = await this.get(id);
    if (!current) throw new DiscoveryTransitionError("proposed", "propose");
    await this.db.batch([
      this.db.prepare("UPDATE ci_discovery_workstreams SET chosen_json = ?, intake_tag_id = ?, expires_at = ?, updated_at = ? WHERE id = ?").bind(
        JSON.stringify(input.chosen ?? current.chosen), input.intakeTagId === undefined ? current.intakeTagId : input.intakeTagId,
        input.expiresAt === undefined ? current.expiresAt : input.expiresAt, input.now, id),
      this.db.prepare("INSERT INTO ci_discovery_events (id, workstream_id, kind, from_state, to_state, detail_json, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), id, input.kind, current.state, current.state, JSON.stringify(input.detail ?? {}), input.now),
    ]);
    return (await this.get(id))!;
  }

  async linkEvidence(workstreamId: string, evidenceId: string, role: "email" | "landing_page" | "file" | "source_page", now: string) {
    await this.db.prepare("INSERT OR IGNORE INTO ci_discovery_evidence (workstream_id, evidence_id, role, linked_at) VALUES (?, ?, ?, ?)")
      .bind(workstreamId, evidenceId, role, now).run();
  }

  async evidenceFor(workstreamId: string): Promise<Array<{ evidenceId: string; role: string; linkedAt: string }>> {
    const { results } = await this.db.prepare("SELECT evidence_id, role, linked_at FROM ci_discovery_evidence WHERE workstream_id = ? ORDER BY linked_at")
      .bind(workstreamId).all<Row>();
    return results.map((row) => ({ evidenceId: String(row.evidence_id), role: String(row.role), linkedAt: String(row.linked_at) }));
  }

  /** Waiting workstreams grouped by company for the Issue Center. */
  async waitingByCompany(): Promise<Array<{ companyId: string; companyName: string; count: number }>> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare(`
      SELECT w.company_id AS company_id, c.name AS company_name, COUNT(*) AS count
      FROM ci_discovery_workstreams w JOIN ci_companies c ON c.id = w.company_id
      WHERE c.status = 'active' AND w.state IN ('awaiting_confirm','awaiting_manual','awaiting_file','stale','failed')
      GROUP BY w.company_id, c.name ORDER BY c.name`).all<Row>();
    return results.map((row) => ({ companyId: String(row.company_id), companyName: String(row.company_name), count: Number(row.count) || 0 }));
  }

  /** Snoozes that have run out come back for a decision. Returns the ids reopened. */
  async wakeSnoozed(now: string): Promise<string[]> {
    const { results } = await this.db.prepare("SELECT id FROM ci_discovery_workstreams WHERE state = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= ?").bind(now).all<Row>();
    const woken: string[] = [];
    for (const row of results) {
      try { await this.transition(String(row.id), "reopen", { now, detail: { reason: "snooze_ended" } }); woken.push(String(row.id)); }
      catch (error) { if (!(error instanceof DiscoveryTransitionError)) throw error; }
    }
    return woken;
  }
}
