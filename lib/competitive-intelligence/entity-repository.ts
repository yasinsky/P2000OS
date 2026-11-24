import { tableExists } from "../table-exists";
import type { EntityMatch } from "./entity-match";
import type { PartnerCandidate, PartnerRelationship, PartnerStatement, PartnerStatementType } from "./partner-candidates";

/** Partners and entity links (migration 0055). Without the tables every read is empty and every write is a no-op. */

export type PartnerState = "proposed" | "accepted" | "rejected";

export interface CompanyPartner {
  id: string;
  companyId: string;
  name: string;
  normalizedName: string;
  relationship: PartnerRelationship;
  state: PartnerState;
  origin: "ai" | "rule" | "manual";
  statementType: PartnerStatementType | null;
  statementId: string | null;
  excerpt: string | null;
  confidence: number | null;
  rationale: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface EntityLink {
  subjectType: PartnerStatementType;
  subjectId: string;
  entityKind: "product" | "partner" | "regulation";
  entityId: string;
  entityName: string;
  origin: "rule" | "ai" | "manual";
  matchedText: string | null;
}

type Row = Record<string, unknown>;

export class D1EntityRepository {
  constructor(private readonly db: D1Database) {}

  private async ready() {
    return (await tableExists(this.db, "ci_company_partners")) && (await tableExists(this.db, "ci_entity_links"));
  }

  async listPartners(companyId: string, states: PartnerState[] = ["accepted"]): Promise<CompanyPartner[]> {
    if (!(await this.ready()) || !states.length) return [];
    const { results } = await this.db.prepare(`
      SELECT * FROM ci_company_partners WHERE company_id = ? AND state IN (SELECT value FROM json_each(?))
      ORDER BY state, created_at DESC, id
    `).bind(companyId, JSON.stringify(states)).all<Row>();
    return results.map((row) => ({
      id: String(row.id), companyId: String(row.company_id), name: String(row.name), normalizedName: String(row.normalized_name),
      relationship: String(row.relationship) as PartnerRelationship, state: String(row.state) as PartnerState, origin: String(row.origin) as CompanyPartner["origin"],
      statementType: (row.statement_type as PartnerStatementType | null) ?? null, statementId: (row.statement_id as string | null) ?? null,
      excerpt: (row.excerpt as string | null) ?? null, confidence: typeof row.confidence === "number" ? row.confidence : null,
      rationale: (row.rationale as string | null) ?? null, createdAt: String(row.created_at), reviewedAt: (row.reviewed_at as string | null) ?? null,
    }));
  }

  /**
   * Statements that can name another organisation: knowledge items about partnerships,
   * acquisitions, affiliations, funding and customers, and accepted partnership, acquisition and
   * funding events. A statement is read again on every run: one statement can name several
   * organisations, and names already on record are dropped by the validator, so re-reading adds
   * nothing but cost, which a run's cap bounds.
   */
  async listPartnerStatements(company: { id: string; name: string }, limit = 40): Promise<PartnerStatement[]> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare(`
      SELECT 'knowledge_item' AS type, k.id AS id, k.statement AS text FROM ci_company_knowledge_items k
      WHERE k.company_id = ? AND k.removed_at IS NULL AND k.topic IN ('partnership','acquisition','affiliation','related-entity','funding','customer-story')
      UNION ALL
      SELECT 'event', ev.id, ev.description FROM ci_events ev
      WHERE ev.company_id = ? AND ev.state = 'accepted' AND ev.event_type IN ('partnership','m_and_a','funding')
      LIMIT ?
    `).bind(company.id, company.id, limit).all<Row>();
    return results.map((row) => ({ type: String(row.type) as PartnerStatementType, id: String(row.id), companyId: company.id, companyName: company.name, text: String(row.text) }));
  }

  /** Normalized names on record per company in any state, so a rejected name is not proposed again. */
  async knownPartnerNames(companyIds: string[]): Promise<Map<string, Set<string>>> {
    const known = new Map<string, Set<string>>();
    if (!(await this.ready()) || !companyIds.length) return known;
    const { results } = await this.db.prepare("SELECT company_id AS companyId, normalized_name AS name FROM ci_company_partners WHERE company_id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(companyIds)).all<Row>();
    for (const row of results) known.set(String(row.companyId), (known.get(String(row.companyId)) ?? new Set()).add(String(row.name)));
    return known;
  }

  /** Stores validated candidates as proposals. A name already on record is left as it is. Returns how many were new. */
  async proposePartners(candidates: PartnerCandidate[], id: () => string, now: string): Promise<number> {
    if (!(await this.ready()) || !candidates.length) return 0;
    const results = await this.db.batch(candidates.map((candidate) => this.db.prepare(`
      INSERT OR IGNORE INTO ci_company_partners (id, company_id, name, normalized_name, relationship, state, origin, statement_type, statement_id, excerpt, confidence, rationale, created_at)
      VALUES (?, ?, ?, ?, ?, 'proposed', 'ai', ?, ?, ?, ?, ?, ?)
    `).bind(id(), candidate.companyId, candidate.name, candidate.normalizedName, candidate.relationship, candidate.statementType, candidate.statementId, candidate.excerpt, candidate.confidence, candidate.rationale, now)));
    return results.reduce((sum, result) => sum + Number(result.meta.changes ?? 0), 0);
  }

  /** A person's decision on a proposal. Only a proposed partner can be decided. */
  async decidePartner(partnerId: string, state: "accepted" | "rejected", now: string): Promise<boolean> {
    if (!(await this.ready())) return false;
    const result = await this.db.prepare("UPDATE ci_company_partners SET state = ?, reviewed_at = ? WHERE id = ? AND state = 'proposed'").bind(state, now, partnerId).run();
    return Number(result.meta.changes ?? 0) > 0;
  }

  /** Replaces the rule-made links of one subject; links a person added are kept. */
  async replaceRuleLinks(subject: { type: PartnerStatementType; id: string }, matches: EntityMatch[], now: string): Promise<void> {
    if (!(await this.ready())) return;
    await this.db.batch([
      this.db.prepare("DELETE FROM ci_entity_links WHERE subject_type = ? AND subject_id = ? AND origin = 'rule'").bind(subject.type, subject.id),
      ...matches.map((match) => this.db.prepare(`
        INSERT OR IGNORE INTO ci_entity_links (subject_type, subject_id, entity_kind, entity_id, entity_name, origin, matched_text, created_at)
        VALUES (?, ?, ?, ?, ?, 'rule', ?, ?)
      `).bind(subject.type, subject.id, match.kind, match.id, match.name, match.matchedText, now)),
    ]);
  }

  /**
   * Everything of one company that can mention a product or partner: accepted and edited
   * signals, accepted events and the knowledge items still on its profile.
   */
  async listLinkSubjects(companyId: string): Promise<Array<{ type: PartnerStatementType; id: string; text: string }>> {
    const { results } = await this.db.prepare(`
      SELECT 'signal' AS type, id, statement AS text FROM ci_signals WHERE company_id = ? AND state IN ('accepted','edited')
      UNION ALL SELECT 'event', id, description FROM ci_events WHERE company_id = ? AND state = 'accepted'
      UNION ALL SELECT 'knowledge_item', id, statement FROM ci_company_knowledge_items WHERE company_id = ? AND removed_at IS NULL
    `).bind(companyId, companyId, companyId).all<Row>();
    return results.map((row) => ({ type: String(row.type) as PartnerStatementType, id: String(row.id), text: String(row.text) }));
  }

  /**
   * Replaces every rule-made link of one company's signals, events and knowledge items with the
   * given matches, in one pass. Links a person added are kept. Returns how many links were written.
   */
  async replaceCompanyRuleLinks(
    companyId: string,
    matches: Array<{ subject: { type: PartnerStatementType; id: string }; match: EntityMatch }>,
    now: string,
  ): Promise<number> {
    if (!(await this.ready())) return 0;
    const clear = this.db.prepare(`
      DELETE FROM ci_entity_links WHERE origin = 'rule' AND (
        (subject_type = 'signal' AND subject_id IN (SELECT id FROM ci_signals WHERE company_id = ?))
        OR (subject_type = 'event' AND subject_id IN (SELECT id FROM ci_events WHERE company_id = ?))
        OR (subject_type = 'knowledge_item' AND subject_id IN (SELECT id FROM ci_company_knowledge_items WHERE company_id = ?)))
    `).bind(companyId, companyId, companyId);
    const inserts = matches.map(({ subject, match }) => this.db.prepare(`
      INSERT OR IGNORE INTO ci_entity_links (subject_type, subject_id, entity_kind, entity_id, entity_name, origin, matched_text, created_at)
      VALUES (?, ?, ?, ?, ?, 'rule', ?, ?)
    `).bind(subject.type, subject.id, match.kind, match.id, match.name, match.matchedText, now));
    // Small batches, as elsewhere: one large batch can exceed a Worker's resource limits.
    await this.db.batch([clear, ...inserts.slice(0, 40)]);
    for (let start = 40; start < inserts.length; start += 40) await this.db.batch(inserts.slice(start, start + 40));
    return matches.length;
  }

  /** How many statements each product or partner of a company is linked from. */
  async linkCounts(companyId: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (!(await this.ready())) return counts;
    const { results } = await this.db.prepare(`
      SELECT entity_kind AS kind, entity_id AS id, COUNT(*) AS n FROM ci_entity_links l
      WHERE (l.subject_type = 'signal' AND l.subject_id IN (SELECT id FROM ci_signals WHERE company_id = ?))
        OR (l.subject_type = 'event' AND l.subject_id IN (SELECT id FROM ci_events WHERE company_id = ?))
        OR (l.subject_type = 'knowledge_item' AND l.subject_id IN (SELECT id FROM ci_company_knowledge_items WHERE company_id = ?))
      GROUP BY entity_kind, entity_id
    `).bind(companyId, companyId, companyId).all<Row>();
    for (const row of results) counts.set(`${row.kind}:${row.id}`, Number(row.n));
    return counts;
  }

  async getPartnerCompany(partnerId: string): Promise<string | null> {
    if (!(await this.ready())) return null;
    const row = await this.db.prepare("SELECT company_id AS companyId FROM ci_company_partners WHERE id = ?").bind(partnerId).first<Row>();
    return row ? String(row.companyId) : null;
  }

  async listLinks(type: PartnerStatementType, subjectIds: string[]): Promise<EntityLink[]> {
    if (!(await this.ready()) || !subjectIds.length) return [];
    const { results } = await this.db.prepare("SELECT * FROM ci_entity_links WHERE subject_type = ? AND subject_id IN (SELECT value FROM json_each(?)) ORDER BY subject_id, entity_kind, entity_name")
      .bind(type, JSON.stringify(subjectIds)).all<Row>();
    return results.map((row) => ({
      subjectType: type, subjectId: String(row.subject_id), entityKind: String(row.entity_kind) as EntityLink["entityKind"], entityId: String(row.entity_id),
      entityName: String(row.entity_name), origin: String(row.origin) as EntityLink["origin"], matchedText: (row.matched_text as string | null) ?? null,
    }));
  }
}
