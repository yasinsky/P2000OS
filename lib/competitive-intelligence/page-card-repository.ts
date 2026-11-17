import { tableExists } from "../table-exists";
import type { PageCard } from "./page-card";

/** Persistence for page cards (migration 0049). Derived data; ci_evidence is only read. */

type Row = Record<string, unknown>;

export interface PendingCardPage {
  evidenceId: string;
  companyId: string;
  canonicalUrl: string | null;
  pageType: string;
  templateKey: string;
  originalContent: string;
}

export interface SavedCard {
  evidenceId: string;
  status: "ok" | "reused" | "rejected";
  canonicalUrl: string | null;
  pageType: string | null;
  fingerprint: string;
  card: PageCard | null;
  dropped: string[];
  rejection: string | null;
  reusedFrom: string | null;
  modelId: string | null;
  costUsd: number | null;
  createdAt: string;
}

export class D1PageCardRepository {
  constructor(private readonly db: D1Database) {}

  async ready() {
    return (await tableExists(this.db, "ci_page_cards")) && (await tableExists(this.db, "ci_page_structures"));
  }

  /** Typed pages without a card, oldest first. Empty shells are skipped: nothing to describe. */
  async pending(limit: number): Promise<PendingCardPage[]> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare(`
      SELECT s.evidence_id AS evidenceId, s.company_id AS companyId, s.canonical_url AS canonicalUrl, s.page_type AS pageType,
             s.template_key AS templateKey, e.original_content AS originalContent
      FROM ci_page_structures s
      JOIN ci_evidence e ON e.id = s.evidence_id
      WHERE s.page_type IS NOT NULL AND NOT (s.page_type = 'other' AND s.block_count <= 3)
        AND NOT EXISTS (SELECT 1 FROM ci_page_cards c WHERE c.evidence_id = s.evidence_id)
      ORDER BY s.created_at, s.evidence_id LIMIT ?
    `).bind(Math.min(10, Math.max(1, limit))).all<Row>();
    return results.map((row) => ({
      evidenceId: String(row.evidenceId), companyId: String(row.companyId), canonicalUrl: (row.canonicalUrl as string | null) ?? null,
      pageType: String(row.pageType), templateKey: String(row.templateKey), originalContent: String(row.originalContent ?? ""),
    }));
  }

  async pendingCount() {
    if (!(await this.ready())) return null;
    const row = await this.db.prepare(`
      SELECT COUNT(*) AS n FROM ci_page_structures s
      WHERE s.page_type IS NOT NULL AND NOT (s.page_type = 'other' AND s.block_count <= 3)
        AND NOT EXISTS (SELECT 1 FROM ci_page_cards c WHERE c.evidence_id = s.evidence_id)
    `).first<{ n: number }>();
    return Number(row?.n ?? 0);
  }

  /** The earlier usable card for the same page content, if any. */
  async reusable(companyId: string, canonicalUrl: string | null, fingerprint: string) {
    if (!canonicalUrl) return null;
    const row = await this.db.prepare(`
      SELECT evidence_id AS evidenceId, card_json AS cardJson FROM ci_page_cards
      WHERE company_id = ? AND canonical_url = ? AND content_fingerprint = ? AND status IN ('ok','reused') AND card_json IS NOT NULL
      ORDER BY created_at LIMIT 1
    `).bind(companyId, canonicalUrl, fingerprint).first<Row>();
    return row ? { evidenceId: String(row.evidenceId), cardJson: String(row.cardJson) } : null;
  }

  async save(input: {
    evidenceId: string; companyId: string; canonicalUrl: string | null; pageType: string; templateKey: string; fingerprint: string;
    schemaVersion: string; status: "ok" | "reused" | "rejected"; reusedFrom?: string | null; cardJson?: string | null;
    dropped?: string[]; rejection?: string | null; modelId?: string | null; costUsd?: number | null; now: string;
  }) {
    await this.db.prepare(`
      INSERT OR REPLACE INTO ci_page_cards (
        evidence_id, company_id, canonical_url, page_type, template_key, content_fingerprint, schema_version, status,
        reused_from, card_json, dropped_json, rejection_reason, model_id, cost_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      input.evidenceId, input.companyId, input.canonicalUrl, input.pageType, input.templateKey, input.fingerprint, input.schemaVersion,
      input.status, input.reusedFrom ?? null, input.cardJson ?? null, JSON.stringify((input.dropped ?? []).slice(0, 20)),
      input.rejection ?? null, input.modelId ?? null, input.costUsd ?? null, input.now,
    ).run();
  }

  /** Lets rejected pages be tried again (for example after a prompt change). */
  async clearRejected() {
    if (!(await this.ready())) return 0;
    const result = await this.db.prepare("DELETE FROM ci_page_cards WHERE status = 'rejected'").run();
    return Number(result.meta.changes ?? 0);
  }

  async stats() {
    if (!(await this.ready())) return null;
    const { results } = await this.db.prepare("SELECT status, COUNT(*) AS n, COALESCE(SUM(cost_usd), 0) AS cost FROM ci_page_cards GROUP BY status").all<Row>();
    return {
      pending: await this.pendingCount(),
      byStatus: Object.fromEntries(results.map((row) => [String(row.status), Number(row.n)])),
      costUsd: Number(results.reduce((sum, row) => sum + Number(row.cost), 0).toFixed(4)),
    };
  }

  /** The card for one evidence page; a reused card points at the page it was copied from. Null when there is none. */
  async forEvidence(evidenceId: string): Promise<SavedCard | null> {
    if (!(await this.ready())) return null;
    const read = async (id: string) => {
      const { results } = await this.db.prepare(`
        SELECT evidence_id AS evidenceId, status, canonical_url AS canonicalUrl, page_type AS pageType, content_fingerprint AS fingerprint,
               card_json AS cardJson, dropped_json AS dropped, rejection_reason AS rejection, reused_from AS reusedFrom,
               model_id AS modelId, cost_usd AS costUsd, created_at AS createdAt
        FROM ci_page_cards WHERE evidence_id = ? LIMIT 1
      `).bind(id).all<Row>();
      return results[0] ? this.toSaved(results[0]) : null;
    };
    const own = await read(evidenceId);
    if (own && !own.card && own.reusedFrom) {
      const source = await read(own.reusedFrom);
      return source ? { ...own, card: source.card, dropped: source.dropped } : own;
    }
    return own;
  }

  private toSaved(row: Row): SavedCard {
    return {
      evidenceId: String(row.evidenceId), status: row.status as SavedCard["status"], canonicalUrl: (row.canonicalUrl as string | null) ?? null,
      pageType: (row.pageType as string | null) ?? null, fingerprint: String(row.fingerprint),
      card: row.cardJson ? (JSON.parse(String(row.cardJson)) as PageCard) : null,
      dropped: JSON.parse(String(row.dropped ?? "[]")) as string[], rejection: (row.rejection as string | null) ?? null,
      reusedFrom: (row.reusedFrom as string | null) ?? null, modelId: (row.modelId as string | null) ?? null,
      costUsd: row.costUsd === null || row.costUsd === undefined ? null : Number(row.costUsd), createdAt: String(row.createdAt),
    };
  }

  async list(limit: number): Promise<SavedCard[]> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare(`
      SELECT evidence_id AS evidenceId, status, canonical_url AS canonicalUrl, page_type AS pageType, content_fingerprint AS fingerprint,
             card_json AS cardJson, dropped_json AS dropped, rejection_reason AS rejection, reused_from AS reusedFrom,
             model_id AS modelId, cost_usd AS costUsd, created_at AS createdAt
      FROM ci_page_cards ORDER BY created_at DESC, evidence_id LIMIT ?
    `).bind(Math.min(100, Math.max(1, limit))).all<Row>();
    return results.map((row) => ({
      evidenceId: String(row.evidenceId), status: row.status as SavedCard["status"], canonicalUrl: (row.canonicalUrl as string | null) ?? null,
      pageType: (row.pageType as string | null) ?? null, fingerprint: String(row.fingerprint),
      card: row.cardJson ? (JSON.parse(String(row.cardJson)) as PageCard) : null,
      dropped: JSON.parse(String(row.dropped ?? "[]")) as string[], rejection: (row.rejection as string | null) ?? null,
      reusedFrom: (row.reusedFrom as string | null) ?? null, modelId: (row.modelId as string | null) ?? null,
      costUsd: row.costUsd === null || row.costUsd === undefined ? null : Number(row.costUsd), createdAt: String(row.createdAt),
    }));
  }
}
