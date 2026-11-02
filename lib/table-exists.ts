/**
 * Whether a table exists. Once seen, a table is remembered for the life of the Worker
 * instance: tables are only ever added, and the check otherwise scans the schema on every request.
 */
const known = new WeakMap<D1Database, Set<string>>();

export async function tableExists(db: D1Database, name: string) {
  const seen = known.get(db) ?? new Set<string>();
  if (seen.has(name)) return true;
  const row = await db.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").bind(name).first();
  if (row) {
    seen.add(name);
    known.set(db, seen);
  }
  return Boolean(row);
}
