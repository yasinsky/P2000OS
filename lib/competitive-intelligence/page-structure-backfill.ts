import { parsePageStructure } from "./page-structure";
import { D1PageStructureRepository } from "./page-structure-repository";
import { SHADOW_MAX_HTML_CHARS, shadowEnabled } from "./page-structure-shadow";
import { tableExists } from "../table-exists";

/**
 * Backfills derived page structure (migration 0047) for evidence stored before the shadow hook
 * existed. Works in small cursor-ordered batches so each call stays well inside a request's CPU
 * budget; call it again with `nextCursor` until `done`. Idempotent: evidence that already has
 * structure is skipped, and nothing in ci_evidence is written.
 *
 * Block roles use the site chrome known when a row is processed, so the first few pages of a
 * site (before 3 distinct URLs share a block) keep repeated blocks as "primary". Later phases
 * re-derive roles from block IDs; the IDs and regions are unaffected.
 */

export const BACKFILL_DEFAULT_LIMIT = 10;
export const BACKFILL_MAX_LIMIT = 25;

// Evidence that is HTML: by media type, or plain-text rows whose content starts like a document.
const HTML_EVIDENCE = `(
  e.media_type LIKE '%html%'
  OR lower(substr(e.original_content, 1, 200)) LIKE '%<!doctype html%'
  OR lower(substr(e.original_content, 1, 200)) LIKE '%<html%'
)`;
const PENDING = `e.original_content != '' AND ${HTML_EVIDENCE}
  AND NOT EXISTS (SELECT 1 FROM ci_page_structures s WHERE s.evidence_id = e.id)`;

export interface BackfillOptions {
  limit?: number;
  /** Evidence id to continue after; omit to start from the beginning. */
  cursor?: string | null;
  /** Parse and count without writing. */
  dryRun?: boolean;
  now?: () => Date;
  env?: Record<string, string | undefined>;
}

export interface BackfillResult {
  /** False when migration 0047 is not applied or the kill switch is on; nothing was touched. */
  available: boolean;
  examined: number;
  recorded: number;
  /** Parsed but nothing readable (e.g. an empty shell page). */
  empty: number;
  failed: Array<{ evidenceId: string; reason: string }>;
  nextCursor: string | null;
  done: boolean;
  /** Evidence still without structure at the start of this batch. */
  pending: number;
}

interface PendingRow {
  id: string;
  company_id: string;
  canonical_url: string | null;
  original_url: string | null;
  original_content: string;
}

export async function pendingPageStructureCount(db: D1Database) {
  if (!(await tableExists(db, "ci_page_structures"))) return null;
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ci_evidence e WHERE ${PENDING}`).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

export async function backfillPageStructures(db: D1Database, options: BackfillOptions = {}): Promise<BackfillResult> {
  const result: BackfillResult = { available: false, examined: 0, recorded: 0, empty: 0, failed: [], nextCursor: options.cursor ?? null, done: true, pending: 0 };
  if (!shadowEnabled(options.env) || !(await tableExists(db, "ci_page_structures"))) return result;
  result.available = true;

  const limit = Math.min(BACKFILL_MAX_LIMIT, Math.max(1, Math.floor(options.limit ?? BACKFILL_DEFAULT_LIMIT)));
  result.pending = (await pendingPageStructureCount(db)) ?? 0;
  const { results: rows } = await db.prepare(`
    SELECT e.id, e.company_id, e.canonical_url, e.original_url, e.original_content
    FROM ci_evidence e
    WHERE e.id > ? AND ${PENDING}
    ORDER BY e.id
    LIMIT ?
  `).bind(options.cursor ?? "", limit).all<PendingRow>();

  const store = new D1PageStructureRepository(db);
  const now = (options.now ?? (() => new Date()))().toISOString();
  for (const row of rows) {
    result.examined += 1;
    result.nextCursor = row.id;
    try {
      const structure = parsePageStructure(row.original_content.slice(0, SHADOW_MAX_HTML_CHARS), {
        url: row.canonical_url ?? row.original_url ?? undefined,
        boilerplateBlockIds: await store.chromeBlockIds(row.company_id),
      });
      if (structure.blocks.length === 0) { result.empty += 1; continue; }
      if (!options.dryRun) await store.record({ evidenceId: row.id, companyId: row.company_id, canonicalUrl: row.canonical_url, structure, now });
      result.recorded += 1;
    } catch (error) {
      result.failed.push({ evidenceId: row.id, reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
    }
  }
  // Exact end: nothing left after the last row looked at (a full batch can still be the last).
  const more = rows.length === limit && result.nextCursor
    ? await db.prepare(`SELECT 1 AS present FROM ci_evidence e WHERE e.id > ? AND ${PENDING} LIMIT 1`).bind(result.nextCursor).first()
    : null;
  result.done = !more;
  return result;
}
