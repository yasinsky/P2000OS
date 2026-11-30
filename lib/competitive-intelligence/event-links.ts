import { claimSimilarity, claimTokens } from "./claim-key";
import { CI_EVENT_TYPE_LABELS, type CiEvent } from "./events";

/**
 * Links between events: a regulatory update and the vendor webinar, whitepaper, blog post or LinkedIn
 * post that responds to it. Suggestions are computed here and never stored; a link exists only after a
 * person verifies it (migration 0064). Pure, so the server, the dialog and the tests share one rule.
 */

export const CI_EVENT_LINK_RELATIONS = ["vendor_response", "related"] as const;
export type CiEventLinkRelation = (typeof CI_EVENT_LINK_RELATIONS)[number];

export const CI_EVENT_LINK_RELATION_LABELS: Record<CiEventLinkRelation, string> = {
  vendor_response: "Vendor response",
  related: "Related",
};

/** A verified link, resolved to the event on the other side. */
export interface CiEventLink {
  id: string;
  relation: CiEventLinkRelation;
  note: string | null;
  verifiedAt: string;
  event: CiEvent;
}

export interface CiEventLinkSuggestion {
  event: CiEvent;
  relation: CiEventLinkRelation;
  /** Plain reason shown to the reviewer. */
  reason: string;
  score: number;
}

/** What kind of piece an event is, in the words a reader uses. Falls back to the event type. */
export function linkedKindLabel(event: Pick<CiEvent, "description" | "context" | "eventType">) {
  const text = `${event.description} ${event.context ?? ""}`.toLowerCase();
  if (/\bwebinar\b/.test(text)) return "Webinar";
  if (/\bwhite ?paper\b/.test(text)) return "Whitepaper";
  if (/\blinkedin\b/.test(text)) return "LinkedIn post";
  if (/\b(blog|article|post)\b/.test(text)) return "Blog post";
  if (/\b(e-?book|guide|report|survey)\b/.test(text)) return "Report or guide";
  return CI_EVENT_TYPE_LABELS[event.eventType];
}

const DAY_MS = 86_400_000;
/** A response can come before the final date too (a kickoff webinar), but mostly follows it. */
const BEFORE_DAYS = 30;
const AFTER_DAYS = 120;
export const MAX_LINK_SUGGESTIONS = 6;

function time(date: string) {
  return new Date(`${date}T00:00:00.000Z`).getTime();
}

function span(event: Pick<CiEvent, "eventDate" | "dates">) {
  const all = [event.eventDate, ...(event.dates ?? []).map((entry) => entry.date)].map(time).filter((value) => !Number.isNaN(value));
  return { from: Math.min(...all), to: Math.max(...all) };
}

function isRegulator(event: Pick<CiEvent, "companyCategory">) {
  return event.companyCategory === "industry_governance";
}

/** The relation a pair would carry: a vendor and a regulator are a response, anything else is related. */
export function relationFor(a: Pick<CiEvent, "companyCategory" | "companyId">, b: Pick<CiEvent, "companyCategory" | "companyId">): CiEventLinkRelation {
  return a.companyId !== b.companyId && isRegulator(a) !== isRegulator(b) ? "vendor_response" : "related";
}

/**
 * Candidates for a reviewer to verify: reviewed events close in time that share wording with this one.
 * Already linked events, the event's own versions and weak matches are left out.
 */
export function suggestLinks(event: CiEvent, candidates: CiEvent[], linkedIds: ReadonlySet<string>, ownVersionIds: ReadonlySet<string> = new Set()): CiEventLinkSuggestion[] {
  const mine = claimTokens(`${event.description} ${event.context ?? ""}`);
  const window = span(event);
  return candidates
    .filter((other) => other.id !== event.id && !ownVersionIds.has(other.id) && !linkedIds.has(other.id) && other.state === "accepted")
    .flatMap((other) => {
      const theirs = claimTokens(`${other.description} ${other.context ?? ""}`);
      const shared = mine.filter((word) => theirs.includes(word));
      if (claimSimilarity(mine, theirs) < 0.2 || shared.length < 2) return [];
      const when = span(other);
      if (when.to < window.from - BEFORE_DAYS * DAY_MS || when.from > window.to + AFTER_DAYS * DAY_MS) return [];
      const relation = relationFor(event, other);
      return [{
        event: other,
        relation,
        score: shared.length,
        reason: `Shares ${shared.slice(0, 4).join(", ")}${shared.length > 4 ? "…" : ""} and falls close in time.`,
      }];
    })
    .sort((a, b) => b.score - a.score || a.event.eventDate.localeCompare(b.event.eventDate))
    .slice(0, MAX_LINK_SUGGESTIONS);
}
