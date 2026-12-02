import { companyIdentity, isOwnUrl, nameKey, type CompanyIdentityInput } from "./company-identity";

/**
 * Where other companies' evidence names this company: by its name or by another name it is known by. A competitor's page that
 * says "CtrlPrint" is a mention of Vicosight. The evidence stays under the company it was collected for; this finds it again
 * from the company named. Read when the page opens, from stored evidence, so nothing goes stale and nothing is written.
 */

export interface Mention {
  evidenceId: string;
  title: string;
  url: string | null;
  companyId: string;
  companyName: string;
  /** The name the page used. */
  matched: string;
  publishedAt: string | null;
}

const MAX_NAMES = 6;
const SCAN_ROWS = 400;

type Row = { id: string; title: string; url: string | null; company_id: string; company_name: string; published_at: string | null; text: string };

export async function loadMentions(db: D1Database, company: CompanyIdentityInput & { id: string }, limit = 40): Promise<Mention[]> {
  const names = companyIdentity(company).names.filter((name) => nameKey(name).length >= 3).slice(0, MAX_NAMES);
  if (!names.length) return [];
  const found = new Map<string, Mention>();
  for (const name of names) {
    const { results } = await db.prepare(`
      SELECT e.id, e.title, COALESCE(e.canonical_url, e.original_url) AS url, e.company_id, c.name AS company_name, e.published_at,
        substr(e.normalized_content, 1, 20000) AS text
      FROM ci_evidence e JOIN ci_companies c ON c.id = e.company_id AND c.status = 'active'
      WHERE e.company_id != ? AND e.duplicate_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        AND (e.normalized_content LIKE ? OR e.title LIKE ?)
      ORDER BY COALESCE(e.published_at, e.retrieved_at) DESC LIMIT ?
    `).bind(company.id, `%${name.replace(/[%_]/g, "")}%`, `%${name.replace(/[%_]/g, "")}%`, SCAN_ROWS).all<Row>();
    const key = ` ${nameKey(name)} `;
    for (const row of results) {
      if (found.has(row.id)) continue;
      // The prefilter is a substring match; keep only pages that use the name as a whole word.
      if (!` ${nameKey(`${row.title} ${row.text}`)} `.includes(key)) continue;
      if (row.url && isOwnUrl(company, row.url)) continue;
      found.set(row.id, { evidenceId: row.id, title: row.title, url: row.url, companyId: row.company_id, companyName: row.company_name, matched: name, publishedAt: row.published_at });
    }
  }
  return [...found.values()].sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "")).slice(0, limit);
}
