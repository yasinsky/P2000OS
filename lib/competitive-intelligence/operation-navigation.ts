import type { CiOperation } from "./types";

export function operationHref(operation: CiOperation): string {
  if (operation.companyId && operation.state === "awaiting_review") {
    const company = `/competitive-intelligence/companies/${encodeURIComponent(operation.companyId)}`;
    if (operation.operationType === "event_extraction") return `${company}?event=${encodeURIComponent(operation.id)}#profile-review`;
    if (operation.operationType === "signal_extraction") return `${company}?signal=${encodeURIComponent(operation.id)}#profile-review`;
    if (operation.proposalId) return `${company}?proposal=${encodeURIComponent(operation.proposalId)}#profile-review`;
    if (operation.scanId) return `${company}?scan=${encodeURIComponent(operation.scanId)}#profile-review`;
  }
  if (operation.resultRoute?.startsWith("/") && !operation.resultRoute.startsWith("//") && !operation.resultRoute.includes("\\")) {
    return operation.resultRoute.replace(/(\/companies\/[^?#]+)#sources$/, "$1?tab=sources#add-source");
  }
  if (operation.companyId) {
    const company = `/competitive-intelligence/companies/${encodeURIComponent(operation.companyId)}`;
    if (operation.scanId) return `${company}?scan=${encodeURIComponent(operation.scanId)}#profile-review`;
    if (operation.operationType === "event_extraction") return `${company}?event=${encodeURIComponent(operation.id)}#profile-review`;
    if (operation.operationType === "signal_extraction") return `${company}?signal=${encodeURIComponent(operation.id)}#profile-review`;
    if (operation.proposalId) return `${company}?proposal=${encodeURIComponent(operation.proposalId)}#profile-review`;
  }
  if (operation.briefId) return `/competitive-intelligence/briefs/${encodeURIComponent(operation.briefId)}`;
  if (operation.evidenceId) return `/competitive-intelligence/evidence/${encodeURIComponent(operation.evidenceId)}`;
  if (operation.companyId) return `/competitive-intelligence/companies/${encodeURIComponent(operation.companyId)}`;
  return "/competitive-intelligence/issues";
}
