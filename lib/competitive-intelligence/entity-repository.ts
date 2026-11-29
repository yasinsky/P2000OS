import { tableExists } from "../table-exists";
import type { EntityMatch } from "./entity-match";
import type { RegulationKind } from "./regulation-candidates";
import type { RegulationResearch } from "./regulation-research";
import type { RegulationProposal, RegulationStatement } from "./regulation-proposal";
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
  entityKind: "product" | "partner" | "regulation" | "format" | "certification";
  entityId: string;
  entityName: string;
  origin: "rule" | "ai" | "manual";
  matchedText: string | null;
}

type Row = Record<string, unknown>;

export const asKind = (value: unknown): RegulationKind => (value === "format" || value === "certification" ? value : "regulation");

export class D1EntityRepository {
  constructor(private readonly db: D1Database) {}

  private async ready() {
    return (await tableExists(this.db, "ci_company_partners")) && (await tableExists(this.db, "ci_entity_links"));
  }

  /** Partner names awaiting a decision, per active company. Empty when partner tracking is not installed yet. */
  async proposedPartnerCounts(): Promise<Array<{ companyId: string; companyName: string; count: number }>> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare(`
      SELECT p.company_id AS companyId, c.name AS companyName, COUNT(*) AS count
      FROM ci_company_partners p JOIN ci_companies c ON c.id = p.company_id
      WHERE p.state = 'proposed' AND c.status = 'active'
      GROUP BY p.company_id, c.name ORDER BY c.name
    `).all<Row>();
    return results.map((row) => ({ companyId: String(row.companyId), companyName: String(row.companyName), count: Number(row.count) }));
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

  /**
   * Accepted and edited signals of active companies that may state support for a regulation: those
   * filed under compliance, standards or security, or worded like it. Newest first.
   */
  async listRegulationStatements(limit = 60): Promise<RegulationStatement[]> {
    const { results } = await this.db.prepare(`
      SELECT s.id AS id, s.company_id AS companyId, c.name AS companyName, s.statement AS text
      FROM ci_signals s JOIN ci_companies c ON c.id = s.company_id
      WHERE s.state IN ('accepted','edited') AND c.status = 'active' AND c.category <> 'industry_governance'
        AND (EXISTS (SELECT 1 FROM ci_signal_relations r WHERE r.signal_id = s.id AND r.relation_type = 'taxonomy_term' AND r.value IN ('compliance','standards-guidance','security'))
          OR s.statement LIKE '%complian%' OR s.statement LIKE '%regulat%' OR s.statement LIKE '%standard%' OR s.statement LIKE '%certif%'
          OR s.statement LIKE '%directive%' OR s.statement LIKE '%taxonomy%' OR s.statement LIKE '%filing%'
          OR s.statement LIKE '%XBRL%' OR s.statement LIKE '%format%')
      ORDER BY s.created_at DESC, s.id LIMIT ?
    `).bind(limit).all<Row>();
    return results.map((row) => ({ type: "signal" as const, id: String(row.id), companyId: String(row.companyId), companyName: String(row.companyName), text: String(row.text) }));
  }

  /** Slugs a person already tracked or ignored. */
  async decidedRegulationSlugs(): Promise<Set<string>> {
    const { results } = await this.db.prepare("SELECT slug FROM ci_regulations").all<Row>();
    return new Set(results.map((row) => String(row.slug)));
  }

  /** Names a person already decided on, so a proposal can be told to reuse them. */
  async decidedRegulationNames(): Promise<string[]> {
    const { results } = await this.db.prepare("SELECT name FROM ci_regulations ORDER BY name").all<Row>();
    return results.map((row) => String(row.name));
  }

  /** For each tracked format, the regulations named in the same statements: a pointer to the compliant reporting it supports. */
  async formatPointers(): Promise<Map<string, Array<{ name: string; statements: number }>>> {
    const pointers = new Map<string, Array<{ name: string; statements: number }>>();
    if (!(await this.ready())) return pointers;
    const { results } = await this.db.prepare(`
      SELECT f.entity_id AS format, r.entity_name AS name, COUNT(*) AS n
      FROM ci_entity_links f JOIN ci_entity_links r ON r.subject_type = f.subject_type AND r.subject_id = f.subject_id AND r.entity_kind = 'regulation'
      WHERE f.entity_kind = 'format' GROUP BY f.entity_id, r.entity_id, r.entity_name ORDER BY n DESC, r.entity_name
    `).all<Row>();
    for (const row of results) pointers.set(String(row.format), [...(pointers.get(String(row.format)) ?? []), { name: String(row.name), statements: Number(row.n) }]);
    return pointers;
  }

  /** Stores validated proposals; a name already proposed is left as it is. Returns how many were new. */
  async proposeRegulations(proposals: RegulationProposal[], now: string): Promise<number> {
    if (!proposals.length || !(await tableExists(this.db, "ci_regulation_proposals"))) return 0;
    const results = await this.db.batch(proposals.map((proposal) => this.db.prepare(`
      INSERT OR IGNORE INTO ci_regulation_proposals (slug, name, kind, company_id, statement_type, statement_id, excerpt, confidence, rationale, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(proposal.slug, proposal.name, proposal.kind, proposal.companyId, proposal.statementType, proposal.statementId, proposal.excerpt, proposal.confidence, proposal.rationale, now)));
    return results.reduce((sum, result) => sum + Number(result.meta.changes ?? 0), 0);
  }

  /** Proposals nobody has decided yet, most confident first. */
  async listRegulationProposals(decided: ReadonlySet<string>): Promise<Array<{ slug: string; name: string; kind: RegulationKind; companyName: string; excerpt: string; confidence: number }>> {
    if (!(await tableExists(this.db, "ci_regulation_proposals"))) return [];
    const { results } = await this.db.prepare(`
      SELECT p.slug, p.name, p.kind, c.name AS companyName, p.excerpt, p.confidence FROM ci_regulation_proposals p JOIN ci_companies c ON c.id = p.company_id
      ORDER BY p.confidence DESC, p.name
    `).all<Row>();
    return results.filter((row) => !decided.has(String(row.slug))).map((row) => ({
      slug: String(row.slug), name: String(row.name), kind: asKind(row.kind), companyName: String(row.companyName), excerpt: String(row.excerpt), confidence: Number(row.confidence),
    }));
  }

  /** Saves the researched explanation of a name, replacing an earlier one. */
  async saveRegulationResearch(research: RegulationResearch, now: string): Promise<void> {
    if (!(await tableExists(this.db, "ci_regulation_research"))) return;
    await this.db.prepare(`
      INSERT INTO ci_regulation_research (slug, name, summary, sources_json, researched_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET name = excluded.name, summary = excluded.summary, sources_json = excluded.sources_json, researched_at = excluded.researched_at
    `).bind(research.slug, research.name, research.summary, JSON.stringify(research.sources), now).run();
  }

  async listRegulationResearch(): Promise<Map<string, RegulationResearch & { researchedAt: string }>> {
    const found = new Map<string, RegulationResearch & { researchedAt: string }>();
    if (!(await tableExists(this.db, "ci_regulation_research"))) return found;
    const { results } = await this.db.prepare("SELECT slug, name, summary, sources_json, researched_at FROM ci_regulation_research").all<Row>();
    for (const row of results) {
      let sources: RegulationResearch["sources"] = [];
      try { sources = JSON.parse(String(row.sources_json)); } catch { /* an unreadable list is shown as no sources */ }
      found.set(String(row.slug), { slug: String(row.slug), name: String(row.name), summary: String(row.summary), sources, researchedAt: String(row.researched_at) });
    }
    return found;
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
