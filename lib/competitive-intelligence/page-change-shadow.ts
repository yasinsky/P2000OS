import { tableExists } from "../table-exists";
import { classifyPageChange, PAGE_CHANGE_VERSION } from "./page-change";

/**
 * Records how a new page version differs from its predecessor. Observation only: any failure
 * (missing table, D1 error, huge page) is swallowed so evidence capture is never affected.
 * `EVIDENCE_CHANGE_SHADOW=off` is the kill switch.
 */

// Comparison runs inside the ingestion request, so very long pages are cut well below the capture limit.
export const CHANGE_MAX_CHARS = 300_000;

export function changeShadowEnabled(env: Record<string, string | undefined> | undefined = globalThis.process?.env) {
  return env?.EVIDENCE_CHANGE_SHADOW?.trim().toLowerCase() !== "off";
}

export async function recordEvidenceChangeShadow(
  db: D1Database,
  evidence: { id: string; companyId: string; previousEvidenceId: string | null; normalizedContent: string },
  now: string,
  env?: Record<string, string | undefined>,
) {
  try {
    if (!evidence.previousEvidenceId || !changeShadowEnabled(env) || !(await tableExists(db, "ci_evidence_changes"))) return false;
    const previous = await db.prepare("SELECT substr(normalized_content, 1, ?) AS content FROM ci_evidence WHERE id = ?")
      .bind(CHANGE_MAX_CHARS, evidence.previousEvidenceId).first<{ content: string }>();
    if (!previous) return false;
    const change = classifyPageChange(previous.content, evidence.normalizedContent.slice(0, CHANGE_MAX_CHARS));
    await db.prepare(`
      INSERT OR REPLACE INTO ci_evidence_changes (
        evidence_id, previous_evidence_id, company_id, materiality, unchanged_count, cosmetic_count,
        substantive_count, added_count, removed_count, truncated, classifier_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      evidence.id, evidence.previousEvidenceId, evidence.companyId, change.materiality, change.unchanged, change.cosmetic,
      change.substantive, change.added, change.removed, change.truncated || evidence.normalizedContent.length > CHANGE_MAX_CHARS ? 1 : 0,
      PAGE_CHANGE_VERSION, now,
    ).run();
    return true;
  } catch {
    return false;
  }
}
