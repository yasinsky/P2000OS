/**
 * Who moved first on a topic, and by how many days the others followed. Built only from
 * publication dates: a first fetch says when we looked, not when a company said it, so a
 * signal with no published date never takes part. Pure functions over rows read elsewhere.
 */

const DAY_MS = 86_400_000;

export interface TopicDate {
  companyId: string;
  topic: string;
  /** Earliest publication date of this company's evidence for the topic. */
  publishedAt: string;
}

export interface CompanyPosition {
  companyId: string;
  firstAt: string;
  /** Days after the first company on this topic; 0 for the leader. */
  lagDays: number;
}

export interface TopicLeadLag {
  topic: string;
  /** Companies with a dated statement on the topic, earliest first. */
  positions: CompanyPosition[];
  leaderId: string;
  /** Days between the first and the last company; the topic's spread. */
  spreadDays: number;
  /** Your company against the leader: null when it has no dated statement on the topic. */
  self: { lagDays: number; ahead: boolean } | null;
}

const day = (value: string) => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.floor(time / DAY_MS) : null;
};

/** Topics where at least two companies have a dated statement, widest spread first. */
export function leadLag(rows: TopicDate[], selfId: string | null): TopicLeadLag[] {
  const byTopic = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const at = day(row.publishedAt);
    if (at === null) continue;
    const companies = byTopic.get(row.topic) ?? new Map<string, number>();
    const known = companies.get(row.companyId);
    if (known === undefined || at < known) companies.set(row.companyId, at);
    byTopic.set(row.topic, companies);
  }
  const result: TopicLeadLag[] = [];
  for (const [topic, companies] of byTopic) {
    if (companies.size < 2) continue;
    const ordered = [...companies.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    const first = ordered[0][1];
    const positions = ordered.map(([companyId, at]) => ({ companyId, firstAt: new Date(at * DAY_MS).toISOString().slice(0, 10), lagDays: at - first }));
    const own = selfId ? positions.find((position) => position.companyId === selfId) : undefined;
    result.push({
      topic, positions, leaderId: positions[0].companyId, spreadDays: positions[positions.length - 1].lagDays,
      self: own ? { lagDays: own.lagDays, ahead: own.lagDays === 0 } : null,
    });
  }
  return result.sort((a, b) => b.spreadDays - a.spreadDays || a.topic.localeCompare(b.topic));
}
