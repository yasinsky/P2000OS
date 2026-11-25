import { tableExists } from "../table-exists";
import { D1GeoRepository } from "./geo-repository";
import { GEO_LADDER_VERSION, GEO_MAX_CHARS, geoLayerEnabled, recordGeoShadow, signalGeoCandidates } from "./geo-shadow";

/**
 * Backfills language and geo affinities (migration 0060) for evidence and signals stored before
 * the ingest hook existed, or processed under an older ladder version. Deterministic only (no
 * model call, no cost). Same shape as page-structure-backfill: small cursor-ordered batches, call
 * again with `nextCursor` until `done`; idempotent; nothing in ci_evidence or ci_signals is
 * written. A subject with no usable cue is still marked processed, so it is not revisited.
 * The AI pass (English translation of non-English excerpts) happens at analysis time, not here.
 */

export const GEO_BACKFILL_DEFAULT_LIMIT = 10;
export const GEO_BACKFILL_MAX_LIMIT = 25;

export type GeoBackfillSubject = "evidence" | "signal";

const PENDING = (table: "ci_evidence" | "ci_signals", subject: GeoBackfillSubject) =>
  `NOT EXISTS (SELECT 1 FROM ci_geo_processed p WHERE p.subject_type = '${subject}' AND p.subject_id = x.id AND p.version = ?)${table === "ci_evidence" ? " AND x.normalized_content != ''" : ""}`;

export interface GeoBackfillOptions {
  subject: GeoBackfillSubject;
  limit?: number;
  /** Subject id to continue after; omit to start from the beginning. */
  cursor?: string | null;
  /** Count what is pending without writing. */
  dryRun?: boolean;
  now?: () => Date;
  env?: Record<string, string | undefined>;
}

export interface GeoBackfillResult {
  /** False when migration 0060 is not applied or GEO_LAYER=off; nothing was touched. */
  available: boolean;
  subject: GeoBackfillSubject;
  examined: number;
  recorded: number;
  failed: Array<{ subjectId: string; reason: string }>;
  nextCursor: string | null;
  done: boolean;
  /** Subjects still unprocessed at the start of this batch. */
  pending: number;
}

const tableOf = (subject: GeoBackfillSubject) => (subject === "evidence" ? "ci_evidence" : "ci_signals");

export async function pendingGeoCount(db: D1Database, subject: GeoBackfillSubject) {
  if (!(await tableExists(db, "ci_geo_processed"))) return null;
  const table = tableOf(subject);
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} x WHERE ${PENDING(table, subject)}`).bind(GEO_LADDER_VERSION).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

export async function backfillGeo(db: D1Database, options: GeoBackfillOptions): Promise<GeoBackfillResult> {
  const { subject } = options;
  const result: GeoBackfillResult = { available: false, subject, examined: 0, recorded: 0, failed: [], nextCursor: options.cursor ?? null, done: true, pending: 0 };
  if (!geoLayerEnabled(options.env) || !(await tableExists(db, "ci_geo_processed")) || !(await tableExists(db, "ci_geo_affinities"))) return result;
  if (subject === "signal" && !(await tableExists(db, "ci_signals"))) return result;
  result.available = true;

  const table = tableOf(subject);
  const limit = Math.min(GEO_BACKFILL_MAX_LIMIT, Math.max(1, Math.floor(options.limit ?? GEO_BACKFILL_DEFAULT_LIMIT)));
  result.pending = (await pendingGeoCount(db, subject)) ?? 0;
  const columns = subject === "evidence"
    ? "x.id, x.company_id, x.canonical_url, x.original_url, x.language, substr(x.normalized_content, 1, ?) AS content"
    : "x.id, x.created_at";
  const binds = subject === "evidence"
    ? [GEO_MAX_CHARS, options.cursor ?? "", GEO_LADDER_VERSION, limit]
    : [options.cursor ?? "", GEO_LADDER_VERSION, limit];
  const { results: rows } = await db.prepare(
    `SELECT ${columns} FROM ${table} x WHERE x.id > ? AND ${PENDING(table, subject)} ORDER BY x.id LIMIT ?`,
  ).bind(...binds).all<Record<string, unknown>>();

  const geo = new D1GeoRepository(db);
  const now = (options.now ?? (() => new Date()))().toISOString();
  for (const row of rows) {
    const id = String(row.id);
    result.examined += 1;
    result.nextCursor = id;
    if (options.dryRun) continue;
    try {
      if (subject === "evidence") {
        const ok = await recordGeoShadow(db, {
          id, companyId: String(row.company_id), canonicalUrl: (row.canonical_url as string | null) ?? null, originalUrl: (row.original_url as string | null) ?? null,
          language: (row.language as string | null) ?? null, normalizedContent: String(row.content ?? ""),
        }, now, options.env);
        if (!ok) throw new Error("geo pass did not complete");
      } else {
        const { results: cited } = await db.prepare(
          "SELECT s.statement, e.evidence_id, e.excerpt FROM ci_signals s LEFT JOIN ci_signal_evidence e ON e.signal_id = s.id WHERE s.id = ?",
        ).bind(id).all<{ statement: string; evidence_id: string | null; excerpt: string | null }>();
        const { results: relations } = await db.prepare("SELECT value FROM ci_signal_relations WHERE signal_id = ? AND relation_type = 'geography'")
          .bind(id).all<{ value: string }>();
        const evidenceIds = [...new Set(cited.map((c) => c.evidence_id).filter((v): v is string => Boolean(v)))];
        const inherited = await geo.listAffinities("evidence", evidenceIds);
        const candidates = signalGeoCandidates({
          statement: cited[0]?.statement ?? "", excerpts: cited.map((c) => c.excerpt).filter((v): v is string => Boolean(v)),
          geography: relations.map((r) => r.value), evidenceIds,
        }, inherited);
        await geo.saveCandidates("signal", id, candidates, now);
        await geo.markProcessed("signal", id, GEO_LADDER_VERSION, now);
      }
      result.recorded += 1;
    } catch (error) {
      result.failed.push({ subjectId: id, reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
    }
  }
  const more = rows.length === limit && result.nextCursor
    ? await db.prepare(`SELECT 1 AS present FROM ${table} x WHERE x.id > ? AND ${PENDING(table, subject)} LIMIT 1`).bind(result.nextCursor, GEO_LADDER_VERSION).first()
    : null;
  result.done = !more;
  return result;
}
