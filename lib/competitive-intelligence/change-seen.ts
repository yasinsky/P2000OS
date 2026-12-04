/**
 * Per-person "seen" markers for Context › Changes (migration 0073). A change is new for a person when
 * it was recorded after their marker for that organisation. Opening the page never moves a marker;
 * only `markSeen` does, and only up to the moment the page was rendered, so a change recorded while the
 * page was open is still new afterwards. A marker only moves forward.
 */

export type SeenMap = Map<string, string>;

export function userKeyOf(email: string | null | undefined) {
  return (email ?? "").trim().toLowerCase() || "local";
}

export async function listSeen(db: D1Database, userKey: string, companyIds: string[]): Promise<SeenMap> {
  const map: SeenMap = new Map();
  for (let index = 0; index < companyIds.length; index += 80) {
    const slice = companyIds.slice(index, index + 80);
    if (!slice.length) continue;
    const { results } = await db.prepare(`SELECT company_id AS companyId, seen_through AS seenThrough FROM ci_change_seen WHERE user_key = ? AND company_id IN (${slice.map(() => "?").join(",")})`)
      .bind(userKey, ...slice).all<{ companyId: string; seenThrough: string }>();
    for (const row of results) map.set(row.companyId, row.seenThrough);
  }
  return map;
}

/** `through` is clamped to `now`: nothing recorded in the future can be marked seen. */
export async function markSeen(db: D1Database, userKey: string, companyIds: string[], through: string, now: Date) {
  const time = Date.parse(through);
  if (!Number.isFinite(time)) throw new RangeError("through must be an ISO timestamp");
  const stamp = new Date(Math.min(time, now.getTime())).toISOString();
  const statements = companyIds.map((companyId) => db.prepare(`
    INSERT INTO ci_change_seen (user_key, company_id, seen_through, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_key, company_id) DO UPDATE SET
      seen_through = CASE WHEN excluded.seen_through > seen_through THEN excluded.seen_through ELSE seen_through END,
      updated_at = excluded.updated_at
  `).bind(userKey, companyId, stamp, now.toISOString()));
  if (statements.length) await db.batch(statements);
  return stamp;
}
