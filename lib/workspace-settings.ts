/** Small workspace settings kept as JSON, for values too few to deserve a table. */

export async function readWorkspaceSetting<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const row = await db.prepare("SELECT value_json AS value FROM workspace_settings WHERE key = ?").bind(key).first<{ value: string }>();
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export async function writeWorkspaceSetting(db: D1Database, key: string, value: unknown, now = new Date()) {
  await db.prepare(`
    INSERT INTO workspace_settings (key, value_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).bind(key, JSON.stringify(value), now.toISOString()).run();
}
