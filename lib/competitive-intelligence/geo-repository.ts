import { tableExists } from "../table-exists";
import type { CompanyPresence } from "./company-presence";
import { resolveAffinity, type GeoCandidate, type ResolvedAffinity, type StoredAffinity } from "./geo-signals";
import { KNOWN_TERRITORY_ROWS } from "./regulation-territories";

/**
 * Geo affinities, regulation territories, evidence language and English translations
 * (migration 0060). Without the tables every read is empty and every write is a no-op, so the
 * layer can ship before the migration is applied. Nothing here ranks or scores anything.
 */

export type GeoSubjectType = "evidence" | "signal" | "event" | "insight" | "regulation" | "company";
export type GeoState = "proposed" | "accepted" | "rejected";

export interface TranslationRow {
  subjectType: "evidence" | "insight" | "signal_evidence" | "event_evidence";
  subjectId: string;
  kind: "summary" | "excerpt";
  sourceLanguage: string;
  textEn: string;
  modelVersion: string;
}

type Row = Record<string, unknown>;
const IN_CHUNK = 50; // D1 allows 100 bound parameters per statement.

export class D1GeoRepository {
  constructor(private readonly db: D1Database) {}

  private ready() {
    return tableExists(this.db, "ci_geo_affinities");
  }

  /** Insert inferred candidates; a person's later decision on the same row is never overwritten. */
  async saveCandidates(subjectType: GeoSubjectType, subjectId: string, candidates: readonly GeoCandidate[], now: string) {
    if (!candidates.length || !(await this.ready())) return 0;
    const statements = candidates.map((c) =>
      this.db.prepare(`
        INSERT INTO ci_geo_affinities (id, subject_type, subject_id, market_id, relation, cue, strength, matched_text, origin, state, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?)
        ON CONFLICT (subject_type, subject_id, market_id, relation, cue) DO UPDATE SET strength = excluded.strength, matched_text = excluded.matched_text
        WHERE ci_geo_affinities.origin <> 'manual'
      `).bind(crypto.randomUUID(), subjectType, subjectId, c.marketId, c.relation, c.cue, c.strength, c.matchedText.slice(0, 300), c.origin, now),
    );
    await this.db.batch(statements);
    return statements.length;
  }

  async markProcessed(subjectType: "evidence" | "signal", subjectId: string, version: string, now: string) {
    if (!(await tableExists(this.db, "ci_geo_processed"))) return;
    await this.db.prepare(`
      INSERT INTO ci_geo_processed (subject_type, subject_id, version, processed_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (subject_type, subject_id) DO UPDATE SET version = excluded.version, processed_at = excluded.processed_at
    `).bind(subjectType, subjectId, version, now).run();
  }

  /** A person accepts or rejects a market for a subject. Stored as a manual row, which overrides inference. */
  async decide(subjectType: GeoSubjectType, subjectId: string, marketId: string, decision: "accepted" | "rejected", now: string) {
    if (!(await this.ready())) return;
    await this.db.prepare(`
      INSERT INTO ci_geo_affinities (id, subject_type, subject_id, market_id, relation, cue, strength, matched_text, origin, state, created_at)
      VALUES (?, ?, ?, ?, 'targets', 'manual', 'strong', NULL, 'manual', ?, ?)
      ON CONFLICT (subject_type, subject_id, market_id, relation, cue) DO UPDATE SET state = excluded.state
    `).bind(crypto.randomUUID(), subjectType, subjectId, marketId, decision, now).run();
  }

  async listAffinities(subjectType: GeoSubjectType, subjectIds: readonly string[]): Promise<Map<string, (StoredAffinity & { matchedText: string | null })[]>> {
    const out = new Map<string, (StoredAffinity & { matchedText: string | null })[]>();
    if (!subjectIds.length || !(await this.ready())) return out;
    for (let i = 0; i < subjectIds.length; i += IN_CHUNK) {
      const chunk = subjectIds.slice(i, i + IN_CHUNK);
      const { results } = await this.db.prepare(
        `SELECT subject_id, market_id, relation, cue, strength, state, matched_text FROM ci_geo_affinities
         WHERE subject_type = ? AND subject_id IN (${chunk.map(() => "?").join(",")})`,
      ).bind(subjectType, ...chunk).all<Row>();
      for (const row of results) {
        const id = String(row.subject_id);
        out.set(id, [...(out.get(id) ?? []), {
          marketId: String(row.market_id), relation: row.relation as StoredAffinity["relation"], cue: row.cue as StoredAffinity["cue"],
          strength: row.strength as StoredAffinity["strength"], state: row.state as GeoState, matchedText: (row.matched_text as string | null) ?? null,
        }]);
      }
    }
    return out;
  }

  /** Resolved affinity per subject; subjects with no rows resolve to "unknown". */
  async resolve(subjectType: GeoSubjectType, subjectIds: readonly string[]): Promise<Map<string, ResolvedAffinity>> {
    const rows = await this.listAffinities(subjectType, subjectIds);
    return new Map(subjectIds.map((id) => [id, resolveAffinity(rows.get(id) ?? [])]));
  }

  /**
   * Stores where a company has offices or legal entities (found by a company scan) as company-level
   * affinities. A scan that read the company's own pages (`prune`) also drops earlier rule-found rows
   * the pages no longer support; rows a person accepted or rejected are never touched.
   */
  async saveCompanyPresence(companyId: string, found: readonly CompanyPresence[], now: string, options: { prune?: boolean } = {}) {
    if (!(await this.ready())) return 0;
    const keep = new Set(found.map((f) => `${f.marketId}|${f.relation}`));
    if (options.prune) {
      const { results } = await this.db.prepare(
        "SELECT id, market_id, relation FROM ci_geo_affinities WHERE subject_type = 'company' AND subject_id = ? AND cue = 'explicit_statement' AND origin = 'rule' AND state = 'proposed'",
      ).bind(companyId).all<{ id: string; market_id: string; relation: string }>();
      const stale = results.filter((row) => !keep.has(`${row.market_id}|${row.relation}`));
      if (stale.length) await this.db.batch(stale.map((row) => this.db.prepare("DELETE FROM ci_geo_affinities WHERE id = ?").bind(row.id)));
    }
    if (!found.length) return 0;
    await this.db.batch(found.map((f) => this.db.prepare(`
      INSERT INTO ci_geo_affinities (id, subject_type, subject_id, market_id, relation, cue, strength, matched_text, origin, state, created_at)
      VALUES (?, 'company', ?, ?, ?, 'explicit_statement', ?, ?, 'rule', 'proposed', ?)
      ON CONFLICT (subject_type, subject_id, market_id, relation, cue) DO UPDATE SET strength = excluded.strength, matched_text = excluded.matched_text
      WHERE ci_geo_affinities.origin <> 'manual'
    `).bind(crypto.randomUUID(), companyId, f.marketId, f.relation, f.strength, `${f.kind}: ${f.label} (${f.sourceUrl})`.slice(0, 300), now)));
    return found.length;
  }

  /** Offices and legal entities known for each company, as presence rows the resolver can corroborate content with. */
  async listCompanyPresence(companyIds: readonly string[]): Promise<Map<string, StoredAffinity[]>> {
    const out = new Map<string, StoredAffinity[]>();
    if (!companyIds.length || !(await this.ready())) return out;
    for (let i = 0; i < companyIds.length; i += IN_CHUNK) {
      const chunk = companyIds.slice(i, i + IN_CHUNK);
      const { results } = await this.db.prepare(
        `SELECT subject_id, market_id, relation, strength, state FROM ci_geo_affinities
         WHERE subject_type = 'company' AND relation IN ('based_in','operates_in') AND state <> 'rejected' AND subject_id IN (${chunk.map(() => "?").join(",")})`,
      ).bind(...chunk).all<Row>();
      for (const row of results) {
        const id = String(row.subject_id);
        // Read as a company prior so it corroborates content without counting as an independent cue.
        out.set(id, [...(out.get(id) ?? []), { marketId: String(row.market_id), relation: row.relation as StoredAffinity["relation"], cue: "company_prior", strength: row.strength as StoredAffinity["strength"], state: row.state as GeoState }]);
      }
    }
    return out;
  }

  /** Resolved affinity per signal, with the signal's company offices and legal entities as corroboration. */
  async resolveSignals(signals: readonly { id: string; companyId: string }[]): Promise<Map<string, ResolvedAffinity>> {
    const rows = await this.listAffinities("signal", signals.map((s) => s.id));
    const presence = await this.listCompanyPresence([...new Set(signals.map((s) => s.companyId))]);
    return new Map(signals.map((s) => [s.id, resolveAffinity([...(rows.get(s.id) ?? []), ...(presence.get(s.companyId) ?? [])])]));
  }

  /** Seed the known regulations' territories. Idempotent; a person's changes are untouched. */
  async seedRegulationTerritories(now: string) {
    if (!(await tableExists(this.db, "ci_regulation_territories"))) return 0;
    await this.db.batch(KNOWN_TERRITORY_ROWS.map((r) =>
      this.db.prepare("INSERT OR IGNORE INTO ci_regulation_territories (regulation_slug, market_id, origin, created_at) VALUES (?, ?, 'rule', ?)").bind(r.slug, r.marketId, now),
    ));
    return KNOWN_TERRITORY_ROWS.length;
  }

  async listRegulationTerritories(slugs: readonly string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (!slugs.length || !(await tableExists(this.db, "ci_regulation_territories"))) return out;
    for (let i = 0; i < slugs.length; i += IN_CHUNK) {
      const chunk = slugs.slice(i, i + IN_CHUNK);
      const { results } = await this.db.prepare(
        `SELECT regulation_slug, market_id FROM ci_regulation_territories WHERE regulation_slug IN (${chunk.map(() => "?").join(",")}) ORDER BY market_id`,
      ).bind(...chunk).all<Row>();
      for (const row of results) out.set(String(row.regulation_slug), [...(out.get(String(row.regulation_slug)) ?? []), String(row.market_id)]);
    }
    return out;
  }

  async saveEvidenceLanguage(evidenceId: string, language: { tag: string; region: string | null; source: "declared" | "detected" | "ai" }, now: string) {
    if (!(await tableExists(this.db, "ci_evidence_language"))) return;
    await this.db.prepare("INSERT OR IGNORE INTO ci_evidence_language (evidence_id, language, region, source, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(evidenceId, language.tag, language.region, language.source, now).run();
  }

  async saveTranslation(row: TranslationRow, now: string) {
    if (!(await tableExists(this.db, "ci_translations"))) return;
    await this.db.prepare(`
      INSERT INTO ci_translations (id, subject_type, subject_id, kind, source_language, target_language, text_en, model_version, created_at)
      VALUES (?, ?, ?, ?, ?, 'en', ?, ?, ?)
      ON CONFLICT (subject_type, subject_id, kind, target_language) DO UPDATE SET text_en = excluded.text_en, model_version = excluded.model_version
    `).bind(crypto.randomUUID(), row.subjectType, row.subjectId, row.kind, row.sourceLanguage, row.textEn, row.modelVersion, now).run();
  }

  async listTranslations(subjectType: TranslationRow["subjectType"], subjectIds: readonly string[]): Promise<Map<string, TranslationRow[]>> {
    const out = new Map<string, TranslationRow[]>();
    if (!subjectIds.length || !(await tableExists(this.db, "ci_translations"))) return out;
    for (let i = 0; i < subjectIds.length; i += IN_CHUNK) {
      const chunk = subjectIds.slice(i, i + IN_CHUNK);
      const { results } = await this.db.prepare(
        `SELECT * FROM ci_translations WHERE subject_type = ? AND subject_id IN (${chunk.map(() => "?").join(",")})`,
      ).bind(subjectType, ...chunk).all<Row>();
      for (const r of results) {
        const id = String(r.subject_id);
        out.set(id, [...(out.get(id) ?? []), {
          subjectType, subjectId: id, kind: r.kind as TranslationRow["kind"], sourceLanguage: String(r.source_language),
          textEn: String(r.text_en), modelVersion: String(r.model_version),
        }]);
      }
    }
    return out;
  }
}
