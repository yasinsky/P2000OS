import { carriesOwnDomain, companyIdentity, excerptNaming, isOwnUrl, nameKey, type CompanyIdentityInput } from "./company-identity";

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
  /** The sentence that names the company, from the page's own prose. */
  excerpt: string;
  publishedAt: string | null;
  /** A person set this page aside as not about the company. It stays out of the list until put back. */
  dismissed?: boolean;
}

/** Pages a person set aside for this company. Empty before the migration is applied. */
async function dismissedIds(db: D1Database, companyId: string): Promise<Set<string>> {
  try {
    const { results } = await db.prepare("SELECT evidence_id AS id FROM ci_company_mention_dismissals WHERE company_id = ?").bind(companyId).all<{ id: string }>();
    return new Set(results.map((row) => row.id));
  } catch { return new Set(); }
}

export async function setMentionDismissed(db: D1Database, companyId: string, evidenceId: string, dismissed: boolean, now = new Date().toISOString()): Promise<void> {
  if (dismissed) await db.prepare("INSERT OR IGNORE INTO ci_company_mention_dismissals (company_id, evidence_id, created_at) VALUES (?, ?, ?)").bind(companyId, evidenceId, now).run();
  else await db.prepare("DELETE FROM ci_company_mention_dismissals WHERE company_id = ? AND evidence_id = ?").bind(companyId, evidenceId).run();
}

const MAX_NAMES = 6;
const SCAN_ROWS = 400;
const MAX_DISMISSED = 20;

type Row = { id: string; title: string; url: string | null; company_id: string; company_name: string; published_at: string | null; text: string };

export async function loadMentions(db: D1Database, company: CompanyIdentityInput & { id: string }, limit = 40): Promise<Mention[]> {
  // One search per distinct name once legal suffixes are dropped: "CtrlPrint AB" and "CtrlPrint" are the same name, and a page
  // that says "CtrlPrint" must be found by the legal entity "CtrlPrint AB".
  const names: string[] = [];
  const seenKeys = new Set<string>();
  for (const name of companyIdentity(company).names) {
    const key = nameKey(name);
    if (key.length >= 3 && !seenKeys.has(key)) { seenKeys.add(key); names.push(name); }
  }
  names.splice(MAX_NAMES);
  if (!names.length) return [];
  const found = new Map<string, Mention>();
  const dismissed = await dismissedIds(db, company.id);
  for (const name of names) {
    // The database narrows by the name's first word (plain substring, any case); the whole name is checked below as whole words.
    const word = (nameKey(name).split(" ")[0] ?? "").replace(/[%_]/g, "");
    const { results } = await db.prepare(`
      SELECT e.id, e.title, COALESCE(e.canonical_url, e.original_url) AS url, e.company_id, c.name AS company_name, e.published_at,
        substr(e.normalized_content, 1, 20000) AS text
      FROM ci_evidence e JOIN ci_companies c ON c.id = e.company_id AND c.status = 'active'
      WHERE e.company_id != ? AND e.duplicate_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        AND (e.normalized_content LIKE ? OR e.title LIKE ?)
      ORDER BY COALESCE(e.published_at, e.retrieved_at) DESC LIMIT ?
    `).bind(company.id, `%${word}%`, `%${word}%`, SCAN_ROWS).all<Row>();
    for (const row of results) {
      if (found.has(row.id)) continue;
      // The prefilter is a substring match. Keep only pages whose own prose uses the name as a whole word: a forwarded
      // email's header and footer carry the forwarder's domain, which is not a mention.
      const hit = excerptNaming(`${row.title}\n${row.text}`, [name]);
      if (!hit) continue;
      if (row.url && isOwnUrl(company, row.url)) continue;
      // A shared name proves nothing by itself: the page must also carry one of the company's own domains.
      if (company.nameShared && !carriesOwnDomain(company, `${row.title}\n${row.text}`)) continue;
      found.set(row.id, { evidenceId: row.id, title: row.title, url: row.url, companyId: row.company_id, companyName: row.company_name, matched: name, excerpt: hit.excerpt, publishedAt: row.published_at, ...(dismissed.has(row.id) ? { dismissed: true } : {}) });
    }
  }
  const all = [...found.values()].sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  // Set-aside pages do not take a place in the list; they follow it, so a person can put one back.
  return [...all.filter((mention) => !mention.dismissed).slice(0, limit), ...all.filter((mention) => mention.dismissed).slice(0, MAX_DISMISSED)];
}
