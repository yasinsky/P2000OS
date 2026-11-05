import { perWorkspace } from "../workspace/server";
import { getCiRepository } from "./repository";
import type { PositioningAxisDef } from "./positioning";
import { CURRENT_MAP_KEY_SQL } from "../context-manual";
import { CiValidationError } from "./types";

/**
 * Storage for positioning axes and suggested positions (migrations 0034/0036).
 * Review batches atomically update placements, proposals and feedback.
 */

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const num = (value: unknown) => (typeof value === "number" ? value : Number(value ?? 0) || 0);

export interface PositioningProposalInsert {
  id: string;
  companyId: string;
  axisSlug: string;
  score: number;
  confidence: number;
  rationale: string;
  signalIds: string[];
  fingerprint: string;
  operationId: string;
  taskId: string;
  providerId: string | null;
  modelId: string | null;
  schemaVersion: string;
  policyVersion: string;
  rubricVersion: string;
  createdAt: string;
}

export interface PositioningProposal extends PositioningProposalInsert {
  state: "proposed" | "accepted" | "adjusted" | "rejected";
  rejectionReason: string | null;
  reviewedAt: string | null;
}

export interface AxisSelection { xSlug: string | null; ySlug: string | null }

export class D1PositioningRepository {
  constructor(readonly db: D1Database) {}

  async listAxisDefs(): Promise<PositioningAxisDef[]> {
    const result = await this.db.prepare(`
      SELECT slug, label, low_label AS lowLabel, high_label AS highLabel, rubric, kind, optional, rubric_version AS rubricVersion
      FROM ci_positioning_axis_defs ORDER BY kind, optional, slug
    `).all<Row>();
    return result.results.map((row) => ({
      slug: String(row.slug), label: String(row.label), lowLabel: String(row.lowLabel), highLabel: String(row.highLabel),
      rubric: String(row.rubric), kind: row.kind === "candidate" ? "candidate" : "default", optional: Boolean(num(row.optional)),
      rubricVersion: String(row.rubricVersion),
    }));
  }

  /** A topic axis the person picked from the suggestions; kept so old proposals still resolve their axis. */
  async upsertCandidateDef(def: PositioningAxisDef, now: string) {
    await this.db.prepare(`
      INSERT INTO ci_positioning_axis_defs (slug, label, low_label, high_label, rubric, kind, optional, rubric_version, created_at)
      VALUES (?, ?, ?, ?, ?, 'candidate', 0, ?, ?)
      ON CONFLICT(slug) DO NOTHING
    `).bind(def.slug, def.label, def.lowLabel, def.highLabel, def.rubric, def.rubricVersion, now).run();
  }

  async getSelection(): Promise<AxisSelection> {
    const row = await this.db.prepare("SELECT x_axis_slug AS xSlug, y_axis_slug AS ySlug FROM ci_positioning_axes WHERE id = 1").first<Row>();
    return { xSlug: text(row?.xSlug), ySlug: text(row?.ySlug) };
  }

  async insertProposals(rows: PositioningProposalInsert[], mapKey: string) {
    if (!rows.length) return;
    const results = await this.db.batch(rows.map((row) => this.db.prepare(`
      INSERT INTO ci_positioning_proposals (id, company_id, axis_slug, score, confidence, rationale, signal_ids_json, fingerprint,
        state, operation_id, task_id, provider_id, model_id, schema_version, policy_version, rubric_version, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ? WHERE ${CURRENT_MAP_KEY_SQL} = ?
    `).bind(row.id, row.companyId, row.axisSlug, row.score, row.confidence, row.rationale, JSON.stringify(row.signalIds), row.fingerprint,
      row.operationId, row.taskId, row.providerId, row.modelId, row.schemaVersion, row.policyVersion, row.rubricVersion, row.createdAt, mapKey)));
    if (results.some((result) => result.meta.changes !== 1)) throw new CiValidationError("The map axes changed during scoring. Reload before trying again.", "POSITIONING_MAP_CHANGED", 409);
  }

  /** The newest proposal per company and axis; older ones stay stored as history. */
  async listLatestProposals(companyIds: string[], axisSlugs: string[]): Promise<PositioningProposal[]> {
    if (!companyIds.length || !axisSlugs.length) return [];
    const result = await this.db.prepare(`
      SELECT p.id, p.company_id AS companyId, p.axis_slug AS axisSlug, p.score, p.confidence, p.rationale, p.signal_ids_json AS signalIdsJson,
        p.fingerprint, p.state, p.rejection_reason AS rejectionReason, p.operation_id AS operationId, p.task_id AS taskId,
        p.provider_id AS providerId, p.model_id AS modelId, p.schema_version AS schemaVersion, p.policy_version AS policyVersion,
        p.rubric_version AS rubricVersion, p.created_at AS createdAt, p.reviewed_at AS reviewedAt
      FROM ci_positioning_proposals p
      WHERE p.company_id IN (SELECT value FROM json_each(?)) AND p.axis_slug IN (SELECT value FROM json_each(?))
        AND NOT EXISTS (
          SELECT 1 FROM ci_positioning_proposals n WHERE n.company_id = p.company_id AND n.axis_slug = p.axis_slug
            AND (n.created_at > p.created_at OR (n.created_at = p.created_at AND n.id > p.id)))
      ORDER BY p.company_id, p.axis_slug
    `).bind(JSON.stringify(companyIds), JSON.stringify(axisSlugs)).all<Row>();
    return result.results.map((row) => ({
      id: String(row.id), companyId: String(row.companyId), axisSlug: String(row.axisSlug), score: num(row.score), confidence: num(row.confidence),
      rationale: String(row.rationale), signalIds: parseIds(row.signalIdsJson), fingerprint: String(row.fingerprint),
      state: String(row.state) as PositioningProposal["state"], rejectionReason: text(row.rejectionReason), operationId: String(row.operationId ?? ""),
      taskId: String(row.taskId ?? ""), providerId: text(row.providerId), modelId: text(row.modelId), schemaVersion: String(row.schemaVersion),
      policyVersion: String(row.policyVersion), rubricVersion: String(row.rubricVersion), createdAt: String(row.createdAt), reviewedAt: text(row.reviewedAt),
    }));
  }

  /** Reviews the pending proposals by id; returns how many were still pending. */
  async reviewProposals(ids: string[], update: { state: "accepted" | "adjusted" | "rejected"; rejectionReason?: string | null; reviewedAt: string }) {
    if (!ids.length) return 0;
    const result = await this.db.prepare(`
      UPDATE ci_positioning_proposals SET state = ?, rejection_reason = ?, reviewed_at = ?
      WHERE state = 'proposed' AND id IN (SELECT value FROM json_each(?))
    `).bind(update.state, update.rejectionReason ?? null, update.reviewedAt, JSON.stringify(ids)).run();
    return Number(result.meta?.changes ?? 0);
  }

  async applyDecision(input: { companyId: string; ids: string[]; mapKey: string; point: { x: number; y: number } | null; state: "accepted" | "adjusted" | "rejected"; rejectionReason: string | null; reviewedAt: string }, feedback?: D1PreparedStatement) {
    const pending = `SELECT COUNT(*) FROM ci_positioning_proposals p WHERE p.state = 'proposed' AND p.company_id = ? AND p.id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM ci_positioning_proposals n WHERE n.company_id = p.company_id AND n.axis_slug = p.axis_slug
        AND (n.created_at > p.created_at OR (n.created_at = p.created_at AND n.id > p.id)))`;
    const ids = JSON.stringify(input.ids);
    const statements: D1PreparedStatement[] = [];
    if (input.point) statements.push(this.db.prepare(`
      INSERT INTO ci_positioning_placements (company_id, x, y, updated_at)
      SELECT ?, ?, ?, ? WHERE ${CURRENT_MAP_KEY_SQL} = ? AND (${pending}) = ?
      ON CONFLICT(company_id) DO UPDATE SET x = excluded.x, y = excluded.y, updated_at = excluded.updated_at
    `).bind(input.companyId, input.point.x, input.point.y, input.reviewedAt, input.mapKey, input.companyId, ids, input.ids.length));
    statements.push(this.db.prepare(`
      UPDATE ci_positioning_proposals SET state = ?, rejection_reason = ?, reviewed_at = ?
      WHERE ${CURRENT_MAP_KEY_SQL} = ? AND (${pending}) = ? AND id IN (SELECT value FROM json_each(?))
    `).bind(input.state, input.rejectionReason, input.reviewedAt, input.mapKey, input.companyId, ids, input.ids.length, ids));
    const reviewIndex = statements.length - 1;
    if (feedback) statements.push(feedback);
    const results = await this.db.batch(statements);
    if (results[reviewIndex]?.meta.changes !== input.ids.length) throw new CiValidationError("The map or pending suggestions changed. Reload before reviewing.", "POSITIONING_REVIEW_CONFLICT", 409);
  }
}

function parseIds(value: unknown): string[] {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

const repositoryCache = new Map<string, D1PositioningRepository>();

export function getPositioningRepository() {
  return perWorkspace(repositoryCache, () => new D1PositioningRepository(getCiRepository().db));
}
