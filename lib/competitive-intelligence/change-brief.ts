import { leadLag } from "./lead-lag";
import { canOrder, signalDate, type SignalDate } from "./signal-date";

/**
 * A short brief for one signal: who it is written for, what it names, and how the same topic stands
 * across the other companies you watch. Built only from rows already stored, with no model call, so
 * every line can be traced to a stored relation, link or date.
 *
 * A signal with a stated or publication date is a move and is compared with moves in the same window.
 * A signal with no such date is a standing fact and is compared with everything on the topic.
 */

export interface BriefSignal {
  id: string;
  companyId: string;
  claimType: number;
  relations: Array<{ relationType: string; value: string }>;
  links: Array<{ entityKind: "product" | "partner" | "regulation" | "format" | "certification"; entityName: string }>;
}

/** One accepted signal on one topic, with the facts its date is worked out from. */
export interface TopicPeerRow {
  topic: string;
  signalId: string;
  companyId: string;
  companyName: string;
  publishedAt: string | null;
  firstSeenAt: string | null;
  timePhrases: string[];
}

export interface TopicComparison {
  topic: string;
  others: Array<{ companyId: string; name: string; signals: number }>;
  /** Whether your own company has a signal on the topic (in the window, for a move); null when the signal is yours or you have no own company. */
  selfHas: boolean | null;
  /** Where this company stands in time on the topic; null for a standing fact or when fewer than two companies have an orderable date. */
  position: string | null;
}

export interface ChangeBrief {
  forWhom: string[];
  /** The products and partners the statement names; null when it names none. */
  names: string | null;
  /** The signal's own date and where it came from; null when nothing dates it. */
  dated: SignalDate | null;
  /** A move (dated by the statement or its publication) rather than a standing fact. */
  move: boolean;
  compares: TopicComparison[];
}

/** How far apart two moves can be and still count as the same movement. */
export const MOVE_WINDOW_DAYS = 90;

/** Segment and geography values are free text that is often not an audience ("customers", "Berlin"). */
const AUDIENCE_RELATIONS = ["persona", "role"];
const DAY_MS = 86_400_000;

const unique = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

export function buildChangeBrief(signal: BriefSignal, peers: TopicPeerRow[], selfId: string | null, now: Date = new Date()): ChangeBrief {
  const forWhom = unique(signal.relations.filter((item) => AUDIENCE_RELATIONS.includes(item.relationType)).map((item) => item.value));
  const products = unique(signal.links.filter((link) => link.entityKind === "product").map((link) => link.entityName));
  const partners = unique(signal.links.filter((link) => link.entityKind === "partner").map((link) => link.entityName));
  const regulations = unique(signal.links.filter((link) => link.entityKind === "regulation").map((link) => link.entityName));
  const formats = unique(signal.links.filter((link) => link.entityKind === "format").map((link) => link.entityName));
  const certifications = unique(signal.links.filter((link) => link.entityKind === "certification").map((link) => link.entityName));
  const names = [
    products.length ? `product ${products.join(", ")}` : "", partners.length ? `partner ${partners.join(", ")}` : "",
    regulations.length ? `regulation ${regulations.join(", ")}` : "", formats.length ? `format ${formats.join(", ")}` : "", certifications.length ? `certification ${certifications.join(", ")}` : "",
  ].filter(Boolean);

  const dateOf = (row: TopicPeerRow) => signalDate({ timePhrases: row.timePhrases, publishedAt: row.publishedAt, firstSeenAt: row.firstSeenAt, now });
  const own = peers.find((row) => row.signalId === signal.id);
  const dated = own ? dateOf(own) : null;
  const move = canOrder(dated);

  // A signal tied to a named regulation is compared on that regulation; the broad "compliance" topic would match nearly everyone.
  const topics = unique([
    ...signal.relations.filter((item) => item.relationType === "taxonomy_term" && !(regulations.length && item.value === "compliance")).map((item) => item.value),
    ...regulations,
  ]);
  const compares = topics.map((topic) => {
    const rows = peers.filter((row) => row.topic === topic).flatMap((row) => {
      const date = dateOf(row);
      if (move && !(row.signalId === signal.id || (canOrder(date) && daysBetween(date.date, dated.date) <= MOVE_WINDOW_DAYS))) return [];
      return [{ row, date: canOrder(date) ? date.date : null }];
    });
    const companies = new Map<string, { name: string; signals: number; first: string | null }>();
    for (const { row, date } of rows) {
      const known = companies.get(row.companyId) ?? { name: row.companyName, signals: 0, first: null };
      known.signals += 1;
      if (date && (!known.first || date < known.first)) known.first = date;
      companies.set(row.companyId, known);
    }
    const others = [...companies.entries()].filter(([id]) => id !== signal.companyId && id !== selfId)
      .map(([companyId, item]) => ({ companyId, name: item.name, signals: item.signals }))
      .sort((a, b) => b.signals - a.signals || a.name.localeCompare(b.name));
    const selfHas = selfId && selfId !== signal.companyId ? companies.has(selfId) : null;
    let position: string | null = null;
    if (move) {
      const order = leadLag([...companies.entries()].flatMap(([companyId, item]) => (item.first ? [{ companyId, topic, publishedAt: item.first }] : [])), null)[0];
      const mine = order?.positions.find((item) => item.companyId === signal.companyId);
      if (order && mine) {
        position = mine.lagDays === 0 ? "First of the companies you watch to say this" : `${mine.lagDays} day${mine.lagDays === 1 ? "" : "s"} after ${companies.get(order.leaderId)?.name ?? "another company"}`;
      }
    }
    return { topic, others, selfHas, position };
  }).filter((item) => item.others.length || item.selfHas !== null || item.position);
  return { forWhom, names: names.length ? names.join(" and ") : null, dated, move, compares };
}

/** Nothing worth a second line: no audience, no named entity and nothing to compare. */
export function isBriefEmpty(brief: ChangeBrief) {
  return !brief.forWhom.length && !brief.compares.length && !brief.names;
}

const KIND_LABEL = { stated: "stated in the text", published: "publication date", seen_by: "first captured" } as const;
export const describeSignalDate = (date: SignalDate) => `${date.date} (${KIND_LABEL[date.kind]})`;
