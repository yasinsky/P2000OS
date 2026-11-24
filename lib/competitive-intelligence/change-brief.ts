import { leadLag } from "./lead-lag";

/**
 * A short brief for one signal: who it is written for (persona and role), what kind of statement it is and what it
 * names, and how the same topic stands across the other companies you watch. Built only from rows
 * already stored, with no model call, so every line can be traced to a stored relation or signal.
 */

export interface BriefSignal {
  companyId: string;
  claimType: number;
  relations: Array<{ relationType: string; value: string }>;
  links: Array<{ entityKind: "product" | "partner"; entityName: string }>;
}

/** One company's accepted signals on one topic, with the earliest publication date among their evidence. */
export interface TopicPeerRow {
  topic: string;
  companyId: string;
  companyName: string;
  signals: number;
  firstPublishedAt: string | null;
}

export interface TopicComparison {
  topic: string;
  others: Array<{ companyId: string; name: string; signals: number }>;
  /** Whether your own company has a signal on the topic; null when the signal is yours or you have no own company. */
  selfHas: boolean | null;
  /** Where this company stands in time on the topic; null when fewer than two companies have a dated statement. */
  position: string | null;
}

export interface ChangeBrief {
  forWhom: string[];
  /** The products and partners the statement names; null when it names none. */
  names: string | null;
  compares: TopicComparison[];
}

/** Segment and geography values are free text that is often not an audience ("customers", "Berlin"). */
const AUDIENCE_RELATIONS = ["persona", "role"];

const unique = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];

function position(topic: string, signal: BriefSignal, rows: TopicPeerRow[], names: Map<string, string>): string | null {
  const dated = rows.flatMap((row) => (row.firstPublishedAt ? [{ companyId: row.companyId, topic, publishedAt: row.firstPublishedAt }] : []));
  const result = leadLag(dated, null)[0];
  const own = result?.positions.find((item) => item.companyId === signal.companyId);
  if (!result || !own) return null;
  if (own.lagDays === 0) return "First of the companies you watch to say this";
  const leader = names.get(result.leaderId) ?? "another company";
  return `${own.lagDays} day${own.lagDays === 1 ? "" : "s"} after ${leader}`;
}

export function buildChangeBrief(signal: BriefSignal, peers: TopicPeerRow[], selfId: string | null): ChangeBrief {
  const forWhom = unique(signal.relations.filter((item) => AUDIENCE_RELATIONS.includes(item.relationType)).map((item) => item.value));
  const products = unique(signal.links.filter((link) => link.entityKind === "product").map((link) => link.entityName));
  const partners = unique(signal.links.filter((link) => link.entityKind === "partner").map((link) => link.entityName));
  const names = [products.length ? `product ${products.join(", ")}` : "", partners.length ? `partner ${partners.join(", ")}` : ""].filter(Boolean);
  const named = names.length ? names.join(" and ") : null;

  const topics = unique(signal.relations.filter((item) => item.relationType === "taxonomy_term").map((item) => item.value));
  const compares = topics.map((topic) => {
    const rows = peers.filter((row) => row.topic === topic);
    const others = rows.filter((row) => row.companyId !== signal.companyId && row.companyId !== selfId)
      .map((row) => ({ companyId: row.companyId, name: row.companyName, signals: row.signals }))
      .sort((a, b) => b.signals - a.signals || a.name.localeCompare(b.name));
    const selfHas = selfId && selfId !== signal.companyId ? rows.some((row) => row.companyId === selfId) : null;
    return { topic, others, selfHas, position: position(topic, signal, rows, new Map(rows.map((row) => [row.companyId, row.companyName]))) };
  }).filter((item) => item.others.length || item.selfHas !== null || item.position);
  return { forWhom, names: named, compares };
}

/** Nothing worth a second line: no audience, no named entity and nothing to compare. */
export function isBriefEmpty(brief: ChangeBrief) {
  return !brief.forWhom.length && !brief.compares.length && !brief.names;
}
