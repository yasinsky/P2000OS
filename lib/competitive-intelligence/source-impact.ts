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

/** Marks what this action rejected, so it can be told apart from a person's own rejections and undone. */
export const SOURCE_REJECTION_PREFIX = "held_source:";
const marker = (sourceId: string) => `${SOURCE_REJECTION_PREFIX}${sourceId}`;

/**
 * Rejects the signals and events still waiting for a decision (proposed, or filed automatically
 * and not yet confirmed) whose only evidence comes from this source. Anything a person reviewed,
 * and anything also supported by another source, is left alone.
 */
export async function rejectUnreviewedFromSource(db: D1Database, sourceId: string, now: string): Promise<{ signals: number; events: number }> {
  const onlyThisSource = (link: string, key: string) =>
    `EXISTS (SELECT 1 FROM ${link} x JOIN ci_evidence ev ON ev.id = x.evidence_id WHERE x.${key} = t.id AND ev.source_id = ?1)
     AND NOT EXISTS (SELECT 1 FROM ${link} x JOIN ci_evidence ev ON ev.id = x.evidence_id WHERE x.${key} = t.id AND ev.source_id IS NOT ?1)`;
  const [signals, events] = await db.batch([
    db.prepare(`UPDATE ci_signals AS t SET state = 'rejected', rejection_reason = ?2, reviewed_at = ?3
      WHERE (t.state = 'proposed' OR (t.state = 'accepted' AND t.reviewed_at IS NULL)) AND ${onlyThisSource("ci_signal_evidence", "signal_id")}`).bind(sourceId, marker(sourceId), now),
    db.prepare(`UPDATE ci_events AS t SET state = 'rejected', rejection_reason = ?2, reviewed_at = ?3
      WHERE t.origin = 'extracted' AND (t.state = 'proposed' OR (t.state = 'accepted' AND t.reviewed_at IS NULL)) AND ${onlyThisSource("ci_event_evidence", "event_id")}`).bind(sourceId, marker(sourceId), now),
  ]);
  return { signals: Number(signals.meta.changes ?? 0), events: Number(events.meta.changes ?? 0) };
}

/** Puts back what rejectUnreviewedFromSource rejected, as waiting for a decision. */
export async function restoreRejectedFromSource(db: D1Database, sourceId: string): Promise<{ signals: number; events: number }> {
  const [signals, events] = await db.batch([
    db.prepare("UPDATE ci_signals SET state = 'proposed', rejection_reason = NULL, reviewed_at = NULL WHERE state = 'rejected' AND rejection_reason = ?").bind(marker(sourceId)),
    db.prepare("UPDATE ci_events SET state = 'proposed', rejection_reason = NULL, reviewed_at = NULL WHERE state = 'rejected' AND rejection_reason = ?").bind(marker(sourceId)),
  ]);
  return { signals: Number(signals.meta.changes ?? 0), events: Number(events.meta.changes ?? 0) };
}
