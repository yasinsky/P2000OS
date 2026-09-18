import type { CiCompanyProfileScan, CiProfileProposalRun } from "./types";

export type CiProfileReviewGroup =
  | { kind: "scan"; source: CiCompanyProfileScan; pendingCount: number }
  | { kind: "proposal"; source: CiProfileProposalRun; pendingCount: number };

export function companyProfileReviewQueue(
  scans: CiCompanyProfileScan[],
  proposals: CiProfileProposalRun[],
  selected: { scan?: string; proposal?: string } = {},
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
  ];
  return groups
    .filter((group) => group.source.status === "pending_review" && group.pendingCount > 0)
    .sort((a, b) =>
      Number(b.source.id === selected[b.kind]) - Number(a.source.id === selected[a.kind]),
    );
}
