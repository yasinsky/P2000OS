import { tableExists } from "../table-exists";
import { publicationDate } from "./page-date";
import { readPageDates } from "./page-structure";
import { looksLikeHtml, SHADOW_MAX_HTML_CHARS } from "./page-structure-shadow";

/**
 * Derived publication dates for captured pages (migration 0060). The date is read from the
 * page's own metadata by page-date.ts and stored beside the evidence, which is immutable.
 * Best effort: a failure here never affects capture.
 */

export interface DatedEvidence {
  id: string;
  canonicalUrl: string | null;
  originalUrl: string | null;
  mediaType: string;
  originalContent: string;
}

export function evidencePublicationDate(evidence: DatedEvidence, now: Date) {
  if (!looksLikeHtml(evidence)) return undefined;
  const url = evidence.canonicalUrl ?? evidence.originalUrl;
  return publicationDate({ ...readPageDates(evidence.originalContent.slice(0, SHADOW_MAX_HTML_CHARS), { url: url ?? undefined }), url }, now);
}

async function save(db: D1Database, evidenceId: string, found: ReturnType<typeof evidencePublicationDate>, now: Date) {
  await db.prepare(`
    INSERT INTO ci_evidence_dates (evidence_id, published_on, source, checked_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(evidence_id) DO UPDATE SET published_on = excluded.published_on, source = excluded.source, checked_at = excluded.checked_at
  `).bind(evidenceId, found?.date ?? null, found?.source ?? null, now.toISOString()).run();
}

/** Reads and stores the date of one newly captured page. */
export async function recordEvidenceDate(db: D1Database, evidence: DatedEvidence, now: Date = new Date()): Promise<boolean> {
  try {
    if (!(await tableExists(db, "ci_evidence_dates"))) return false;
    const found = evidencePublicationDate(evidence, now);
    if (found === undefined) return false;
    await save(db, evidence.id, found, now);
    return true;
  } catch {
    return false;
  }
}

export const DATE_BACKFILL_LIMIT = 20;

/** Checks stored pages that have no row yet, in id order, one small batch per call; call again with nextCursor until done. */
export async function backfillEvidenceDates(db: D1Database, options: { limit?: number; cursor?: string | null; now?: Date } = {}) {
  const result = { available: false, examined: 0, dated: 0, nextCursor: options.cursor ?? null as string | null, done: true };
  if (!(await tableExists(db, "ci_evidence_dates"))) return result;
  result.available = true;
  const limit = Math.min(DATE_BACKFILL_LIMIT, Math.max(1, Math.floor(options.limit ?? 10)));
  const now = options.now ?? new Date();
  const pending = `e.published_at IS NULL AND e.original_content != '' AND NOT EXISTS (SELECT 1 FROM ci_evidence_dates d WHERE d.evidence_id = e.id)
    AND (e.media_type LIKE '%html%' OR lower(substr(e.original_content, 1, 200)) LIKE '%<!doctype html%' OR lower(substr(e.original_content, 1, 200)) LIKE '%<html%')`;
  const { results } = await db.prepare(`
    SELECT e.id, e.canonical_url AS canonicalUrl, e.original_url AS originalUrl, e.media_type AS mediaType, e.original_content AS originalContent
    FROM ci_evidence e WHERE e.id > ? AND ${pending} ORDER BY e.id LIMIT ?
  `).bind(options.cursor ?? "", limit).all<DatedEvidence>();
  for (const row of results) {
    result.examined += 1;
    result.nextCursor = row.id;
    try {
      const found = evidencePublicationDate(row, now);
      // A page that cannot be read is left unchecked so a later run tries again.
      if (found === undefined) continue;
      await save(db, row.id, found, now);
      if (found) result.dated += 1;
    } catch { /* an unreadable page stays unchecked */ }
  }
  const more = results.length === limit && result.nextCursor
    ? await db.prepare(`SELECT 1 AS present FROM ci_evidence e WHERE e.id > ? AND ${pending} LIMIT 1`).bind(result.nextCursor).first()
    : null;
  result.done = !more;
  return result;
}
