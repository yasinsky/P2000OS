import type {
  CiCompanyProfileScan,
  CiEventCandidateSet,
  CiProfileProposalRun,
  CiReviewDecisionList,
  CiSignalCandidateSet,
} from "./types";

export type { CiReviewDecision, CiReviewDecisionEntry, CiReviewDecisionList } from "./types";

/**
 * One review queue on the company page. Scans and evidence proposals exist today;
 * event and signal candidate sets arrive with the timeline and signals branches and
 * are rendered by their own item renderers while the decision list stays shared.
 */
export type CiProfileReviewGroup =
  | { kind: "scan"; source: CiCompanyProfileScan; pendingCount: number }
  | { kind: "proposal"; source: CiProfileProposalRun; pendingCount: number }
  | { kind: "event"; source: CiEventCandidateSet; pendingCount: number }
  | { kind: "signal"; source: CiSignalCandidateSet; pendingCount: number };

/** Sets and decisions are different units; always say which one a number counts. */
export function reviewCountLabel({ sets, decisions }: { sets: number; decisions?: number }): string {
  const setText = `${sets} set${sets === 1 ? "" : "s"}`;
  if (decisions === undefined) return `${setText} to review`;
  return `${decisions} decision${decisions === 1 ? "" : "s"} in ${setText}`;
}

export type CiReviewGroupKind = CiProfileReviewGroup["kind"];

export type CiReviewSelection = Partial<Record<CiReviewGroupKind, string>>;

export interface CiReviewCandidates {
  events?: CiEventCandidateSet[];
  signals?: CiSignalCandidateSet[];
}

export function companyProfileReviewQueue(
  scans: CiCompanyProfileScan[],
  proposals: CiProfileProposalRun[],
  selected: CiReviewSelection = {},
  candidates: CiReviewCandidates = {},
): CiProfileReviewGroup[] {
  // Evidence proposals retain a strict version check; scans can rebase after
  // a proposal is applied. Show proposals first unless a review was deep-linked.
  const groups: CiProfileReviewGroup[] = [
    ...proposals.map((source) => ({
      kind: "proposal" as const,
      source,
      pendingCount: source.suggestions.filter((item) => item.status === "pending").length,
    })),
    ...scans.map((source) => ({
      kind: "scan" as const,
      source,
      pendingCount: source.suggestions.filter((item) => item.status === "pending").length +
        (source.knowledgeCandidates ?? []).filter((item) => item.status === "pending").length,
    })),
    ...(candidates.events ?? []).map((source) => ({
      kind: "event" as const,
      source,
      pendingCount: source.items.filter((item) => item.status === "proposed").length,
    })),
    ...(candidates.signals ?? []).map((source) => ({
      kind: "signal" as const,
      source,
      pendingCount: source.items.filter((item) => item.status === "proposed").length,
    })),
  ];
  return groups
    .filter((group) => group.source.status === "pending_review" && group.pendingCount > 0)
    .sort((a, b) =>
      Number(b.source.id === selected[b.kind]) - Number(a.source.id === selected[a.kind]),
    );
}

/** The review endpoint each group kind submits its decision list to. */
export function reviewEndpoint(companyId: string, group: CiProfileReviewGroup) {
  const base = `/api/v1/competitive-intelligence/companies/${companyId}`;
  switch (group.kind) {
    case "scan": return `${base}/profile-scans/${group.source.id}/review`;
    case "proposal": return `${base}/profile-proposals/${group.source.id}/review`;
    case "event": return `${base}/event-candidates/${group.source.id}/review`;
    case "signal": return `${base}/signal-candidates/${group.source.id}/review`;
  }
}

/** True once every pending item has a decision and every rejection has a reason. */
export function isDecisionListComplete(
  itemIds: string[],
  decisions: Record<string, "accept" | "edit" | "reject" | undefined>,
  reasons: Record<string, string | undefined>,
) {
  return itemIds.every((id) => (
    decisions[id] === "reject" ? Boolean(reasons[id]) : Boolean(decisions[id])
  ));
}

/** Builds the shared decision list from the per-item state the renderers keep. */
export function buildDecisionList(
  itemIds: string[],
  state: {
    decisions: Record<string, "accept" | "edit" | "reject" | undefined>;
    edits?: Record<string, string | undefined>;
    reasons?: Record<string, string | undefined>;
    defaults?: Record<string, string>;
    /** Signals: per-item answer to "Same as existing signal?". */
    matches?: Record<string, "same" | "new" | undefined>;
  },
): CiReviewDecisionList {
  return itemIds.map((itemId) => {
    const decision = state.decisions[itemId] ?? "reject";
    return {
      itemId,
      decision,
      editedValue: decision === "edit" ? state.edits?.[itemId] ?? state.defaults?.[itemId] : undefined,
      reasonCode: decision === "reject" ? state.reasons?.[itemId] : undefined,
      ...(state.matches?.[itemId] ? { matchDecision: state.matches[itemId] } : {}),
    };
  });
}
