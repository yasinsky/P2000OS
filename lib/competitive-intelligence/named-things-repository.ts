import { tableExists } from "../table-exists";
import { ERROR_PAGE_SQL } from "./capture-quality";
import {
  CI_NAMED_THING_KINDS,
  normalizeThingName,
  type CiNamedThingKind,
  type CiNamedThingState,
  type NamedThing,
  type NamedThingDocument,
  type NamedThingFinding,
  type NamedThingStore,
  type SitePage,
} from "./named-things";

/** Named things and what mentions them (migration 0065). Without the tables every read is empty and every write a no-op. */

type Row = Record<string, unknown>;

const LIVE_EVIDENCE = `e.duplicate_of_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
  AND e.normalized_content <> ''
  AND NOT ${ERROR_PAGE_SQL}`;

export class D1NamedThingRepository implements NamedThingStore {
  constructor(private readonly db: D1Database) {}

  private ready?: Promise<boolean>;
  private available() {
    this.ready ??= tableExists(this.db, "ci_named_things");
    return this.ready;
  }

  async listUnreadEvidence(companyId: string, limit: number): Promise<NamedThingDocument[]> {
    if (!await this.available()) return [];
    const result = await this.db.prepare(`
      SELECT e.id, e.title, COALESCE(e.canonical_url, e.original_url) AS url, e.media_type AS mediaType,
             e.retrieved_at AS retrievedAt, e.normalized_content AS content
      FROM ci_evidence e
      WHERE e.company_id = ? AND ${LIVE_EVIDENCE}
        AND e.media_type NOT LIKE 'application/vnd.pmm-os.search-grounded%'
        AND NOT EXISTS (SELECT 1 FROM ci_named_thing_reads r WHERE r.evidence_id = e.id)
      ORDER BY e.retrieved_at DESC, e.id LIMIT ?
    `).bind(companyId, Math.min(20, Math.max(1, limit))).all<Row>();
    return result.results.map((row) => ({
      id: String(row.id), title: String(row.title ?? ""), url: row.url ? String(row.url) : null,
      mediaType: String(row.mediaType ?? ""), retrievedAt: String(row.retrievedAt ?? ""), content: String(row.content ?? ""),
    }));
  }

  async countUnreadEvidence(companyId: string): Promise<number> {
    if (!await this.available()) return 0;
    const row = await this.db.prepare(`
      SELECT COUNT(*) AS n FROM ci_evidence e
      WHERE e.company_id = ? AND ${LIVE_EVIDENCE}
        AND e.media_type NOT LIKE 'application/vnd.pmm-os.search-grounded%'
        AND NOT EXISTS (SELECT 1 FROM ci_named_thing_reads r WHERE r.evidence_id = e.id)
    `).bind(companyId).first<Row>();
    return Number(row?.n ?? 0);
  }

  async recordReads(companyId: string, evidenceIds: string[], findings: NamedThingFinding[], now: string, id: () => string) {
    if (!await this.available() || !evidenceIds.length) return { things: 0 };
    const statements: D1PreparedStatement[] = [];
    const found = new Map<string, number>();
    const thingIds = new Map<string, string>();
    for (const finding of findings) {
      const key = normalizeThingName(finding.name);
      if (!key) continue;
      const thingId = thingIds.get(key) ?? id();
      thingIds.set(key, thingId);
      found.set(finding.evidenceId, (found.get(finding.evidenceId) ?? 0) + 1);
      statements.push(
        this.db.prepare(`
          INSERT INTO ci_named_things (id, company_id, name, normalized_name, kind, state, first_seen_at, last_seen_at)
          VALUES (?, ?, ?, ?, ?, 'tracked', ?, ?)
          ON CONFLICT (company_id, normalized_name) DO UPDATE SET last_seen_at = MAX(last_seen_at, excluded.last_seen_at)
        `).bind(thingId, companyId, finding.name, key, finding.kind, now, now),
        // The conflict clause keeps the first row's id, so the mention looks the thing up by name.
        this.db.prepare(`
          INSERT OR IGNORE INTO ci_named_thing_mentions (thing_id, evidence_id, excerpt, created_at)
          SELECT t.id, ?, ?, ? FROM ci_named_things t WHERE t.company_id = ? AND t.normalized_name = ?
        `).bind(finding.evidenceId, finding.excerpt, now, companyId, key),
      );
    }
    for (const evidenceId of evidenceIds) {
      statements.push(this.db.prepare("INSERT OR REPLACE INTO ci_named_thing_reads (evidence_id, read_at, found) VALUES (?, ?, ?)").bind(evidenceId, now, found.get(evidenceId) ?? 0));
    }
    await this.db.batch(statements);
    return { things: thingIds.size };
  }

  async listThings(companyId: string): Promise<NamedThing[]> {
    if (!await this.available()) return [];
    const [things, mentions] = await Promise.all([
      this.db.prepare("SELECT id, company_id AS companyId, name, normalized_name AS normalizedName, kind, state, first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt FROM ci_named_things WHERE company_id = ? ORDER BY name").bind(companyId).all<Row>(),
      this.db.prepare(`
        SELECT m.thing_id AS thingId, m.evidence_id AS evidenceId, m.excerpt, e.title,
               COALESCE(e.canonical_url, e.original_url) AS url, e.media_type AS mediaType, e.retrieved_at AS retrievedAt
        FROM ci_named_thing_mentions m
        JOIN ci_named_things t ON t.id = m.thing_id AND t.company_id = ?
        JOIN ci_evidence e ON e.id = m.evidence_id
        WHERE e.duplicate_of_id IS NULL AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
      `).bind(companyId).all<Row>(),
    ]);
    const byThing = new Map<string, NamedThing["mentions"]>();
    for (const row of mentions.results) {
      const list = byThing.get(String(row.thingId)) ?? [];
      list.push({
        evidenceId: String(row.evidenceId), title: String(row.title ?? ""), url: row.url ? String(row.url) : null,
        mediaType: String(row.mediaType ?? ""), retrievedAt: String(row.retrievedAt ?? ""), excerpt: String(row.excerpt ?? ""),
      });
      byThing.set(String(row.thingId), list);
    }
    return things.results.map((row) => ({
      id: String(row.id), companyId: String(row.companyId), name: String(row.name), normalizedName: String(row.normalizedName),
      kind: (CI_NAMED_THING_KINDS.find((kind) => kind === row.kind) ?? "other") as CiNamedThingKind,
      state: row.state as CiNamedThingState, firstSeenAt: String(row.firstSeenAt), lastSeenAt: String(row.lastSeenAt),
      mentions: byThing.get(String(row.id)) ?? [],
    }));
  }

  async listSitePages(companyId: string): Promise<SitePage[]> {
    const result = await this.db.prepare(`
      SELECT e.id, e.title, COALESCE(e.canonical_url, e.original_url) AS url, e.normalized_content AS text
      FROM ci_evidence e
      WHERE e.company_id = ? AND ${LIVE_EVIDENCE}
        AND e.media_type LIKE 'text/html%' AND COALESCE(e.canonical_url, e.original_url) IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM ci_evidence n
          WHERE n.company_id = e.company_id AND COALESCE(n.canonical_url, n.original_url) = COALESCE(e.canonical_url, e.original_url)
            AND n.duplicate_of_id IS NULL AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar2 WHERE ar2.evidence_id = n.id)
            AND (n.retrieved_at > e.retrieved_at OR (n.retrieved_at = e.retrieved_at AND n.id > e.id))
        )
    `).bind(companyId).all<Row>();
    return result.results.map((row) => ({ id: String(row.id), url: String(row.url), title: String(row.title ?? ""), text: String(row.text ?? "") }));
  }

  async getEvidenceContent(evidenceId: string) {
    const row = await this.db.prepare("SELECT normalized_content AS content FROM ci_evidence WHERE id = ?").bind(evidenceId).first<Row>();
    return row ? String(row.content ?? "") : null;
  }

  async markSeen(thingIds: string[], now: string) {
    if (!await this.available() || !thingIds.length) return;
    await this.db.batch(thingIds.map((id) => this.db.prepare(
      "UPDATE ci_named_things SET last_seen_at = ?, state = CASE WHEN state = 'flagged' THEN 'tracked' ELSE state END, flagged_at = CASE WHEN state = 'flagged' THEN NULL ELSE flagged_at END WHERE id = ?",
    ).bind(now, id)));
  }

  async markFlagged(thingId: string, signalId: string, now: string) {
    if (!await this.available()) return;
    await this.db.prepare("UPDATE ci_named_things SET state = 'flagged', flagged_at = ?, signal_id = ? WHERE id = ?").bind(now, signalId, thingId).run();
  }
}
