import { statedDays } from "./history-cutoff";
import { buildDecisionList } from "./profile-review-queue";
import type { CiReviewDecisionList, CiSignalCandidate, CiSignalCandidateSet } from "./types";

/**
 * A page read in full can queue dozens of candidates across several review sets. This groups the waiting signals by the
 * page they came from, shows the newest few of each page first, and lets one choice settle a whole page. Every
 * candidate still gets an explicit decision: the group choice writes it, and the reviewer can open any row to change it.
 */

/** Candidates shown per page before "show more". */
export const GROUP_CAP = 5;

export interface PageGroupItem {
  setId: string;
  candidate: CiSignalCandidate;
}

export interface SignalPageGroup {
  key: string;
  label: string;
  /** Newest first, then strongest. */
  items: PageGroupItem[];
}

export type GroupChoice = "accept_all" | "top_reject_rest" | "reject_all";

/** One form per page: host and path, no query, fragment, trailing slash or leading www. */
export function pageKey(url: string) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.hostname.replace(/^www\./, "").toLowerCase()}${path.toLowerCase()}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

function labelFor(key: string) {
  return key.length > 80 ? `${key.slice(0, 77)}…` : key;
}

/** The waiting signals of every set, grouped by source page. Pages with the most candidates come first. */
export function groupByPage(sets: CiSignalCandidateSet[]): SignalPageGroup[] {
  const groups = new Map<string, SignalPageGroup>();
  for (const set of sets) {
    for (const candidate of set.items) {
      if (candidate.status !== "proposed") continue;
      const first = candidate.evidenceReferences[0];
      const key = first ? pageKey(first.sourceUrl) : "no-source";
      const group = groups.get(key) ?? { key, label: key === "no-source" ? "No source page" : labelFor(key), items: [] };
      group.items.push({ setId: set.id, candidate });
      groups.set(key, group);
    }
  }
  for (const group of groups.values()) {
    // Newest first, so a page of release notes never shows its oldest entries among the latest. Undated claims follow, strongest first.
    const dated = new Map(group.items.map((entry) => [entry.candidate.id, signalDay(entry.candidate)]));
    group.items.sort((a, b) => {
      const dayA = dated.get(a.candidate.id) ?? "";
      const dayB = dated.get(b.candidate.id) ?? "";
      return dayB.localeCompare(dayA) || b.candidate.confidence - a.candidate.confidence || a.candidate.createdAt.localeCompare(b.candidate.createdAt) || a.candidate.id.localeCompare(b.candidate.id);
    });
  }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key));
}

/** The latest day a candidate states, or null when it states none. */
export function signalDay(candidate: CiSignalCandidate) {
  const days = statedDays(candidate.statement, candidate.relations.filter((relation) => relation.relationType === "time_context").map((relation) => relation.value));
  return days.length ? days[days.length - 1] : null;
}

export interface GroupDecisions {
  decisions: Record<string, "accept" | "reject">;
  reasons: Record<string, string>;
  /** Accepted candidates that restate a signal you have take the "same signal, add the new detail" answer. */
  matches: Record<string, "update">;
}

/** The decisions one group choice writes for every candidate of the group. */
export function applyGroupChoice(group: SignalPageGroup, choice: GroupChoice, cap = GROUP_CAP): GroupDecisions {
  const out: GroupDecisions = { decisions: {}, reasons: {}, matches: {} };
  group.items.forEach(({ candidate }, index) => {
    const accept = choice === "accept_all" || (choice === "top_reject_rest" && index < cap);
    if (accept) {
      out.decisions[candidate.id] = "accept";
      if (candidate.matchesSignalId) out.matches[candidate.id] = "update";
    } else {
      out.decisions[candidate.id] = "reject";
      out.reasons[candidate.id] = choice === "reject_all" ? "irrelevant" : "insignificant";
    }
  });
  return out;
}

/** One decision list per review set, ready for the batch endpoint. Only sets whose every candidate is decided are included. */
export function decisionListsBySet(
  sets: CiSignalCandidateSet[],
  state: {
    decisions: Record<string, "accept" | "edit" | "reject" | undefined>;
    edits: Record<string, string | undefined>;
    reasons: Record<string, string | undefined>;
    matches: Record<string, "same" | "new" | "update" | undefined>;
  },
): Array<{ setId: string; decisions: CiReviewDecisionList }> {
  const lists: Array<{ setId: string; decisions: CiReviewDecisionList }> = [];
  for (const set of sets) {
    const items = set.items.filter((item) => item.status === "proposed");
    if (!items.length) continue;
    const ids = items.map((item) => item.id);
    const defaults = Object.fromEntries(items.map((item) => [item.id, item.statement]));
    const decided = ids.every((id) => {
      const decision = state.decisions[id];
      if (!decision) return false;
      if (decision === "reject") return Boolean(state.reasons[id]);
      return !items.find((item) => item.id === id)?.matchesSignalId || Boolean(state.matches[id]);
    });
    if (decided) lists.push({ setId: set.id, decisions: buildDecisionList(ids, { ...state, defaults }) });
  }
  return lists;
}
