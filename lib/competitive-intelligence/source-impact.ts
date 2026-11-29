/**
 * What a source has already contributed. For a source held because it may belong to another
 * organisation, this shows how much collected material would be affected before anyone acts.
 * Read-only.
 */
export interface SourceImpact {
  evidence: number;
  signals: number;
  events: number;
}

export async function sourceImpact(db: D1Database, sourceId: string): Promise<SourceImpact> {
  const live = "e.source_id = ? AND e.duplicate_of_id IS NULL AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)";
  const one = async (sql: string) => Number((await db.prepare(sql).bind(sourceId).first<{ n: number }>())?.n ?? 0);
  const [evidence, signals, events] = await Promise.all([
    one(`SELECT COUNT(*) AS n FROM ci_evidence e WHERE ${live}`),
    one(`SELECT COUNT(DISTINCT s.id) AS n FROM ci_signals s JOIN ci_signal_evidence se ON se.signal_id = s.id JOIN ci_evidence e ON e.id = se.evidence_id
         WHERE ${live} AND s.state IN ('proposed','accepted','edited')`),
    one(`SELECT COUNT(DISTINCT v.id) AS n FROM ci_events v JOIN ci_event_evidence ee ON ee.event_id = v.id JOIN ci_evidence e ON e.id = ee.evidence_id
         WHERE ${live} AND v.state IN ('proposed','accepted')`),
  ]);
  return { evidence, signals, events };
}

export function impactLabel(impact: SourceImpact): string {
  const part = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (!impact.evidence && !impact.signals && !impact.events) return "Nothing collected from it yet.";
  return `Already collected: ${part(impact.evidence, "evidence item")}, ${part(impact.signals, "signal")}, ${part(impact.events, "event")}.`;
}
