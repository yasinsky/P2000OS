/**
 * Signal vocabulary (signals PRD, migration 0031). Dependency-free so client components
 * (Signals tab, review cards) can import it. The relation list mirrors the SQL CHECK on
 * ci_signal_relations.relation_type; a test enforces that.
 */

export const CI_SIGNAL_RELATION_TYPES = [
  "role",
  "persona",
  "segment",
  "geography",
  "time_context",
  "buying_stage",
  "taxonomy_term",
  "event",
] as const;
export type CiSignalRelationType = (typeof CI_SIGNAL_RELATION_TYPES)[number];

export const CI_SIGNAL_RELATION_LABELS: Record<CiSignalRelationType, string> = {
  role: "Role",
  persona: "Persona",
  segment: "Segment",
  geography: "Geography",
  time_context: "Time",
  buying_stage: "Buying stage",
  taxonomy_term: "Topic",
  event: "Event",
};

/** Relations whose value is free text, validated only as non-empty and bounded. */
export const CI_SIGNAL_FREE_TEXT_RELATIONS: readonly CiSignalRelationType[] = ["role", "segment", "geography", "time_context"];

/** Framework D1 claim types. */
export const CI_SIGNAL_CLAIM_TYPES = [
  [1, "Verifiable fact"],
  [2, "Self-description"],
  [3, "Third-party experience"],
  [4, "Opinion or speculation"],
] as const;
export type CiSignalClaimType = (typeof CI_SIGNAL_CLAIM_TYPES)[number][0];

export function claimTypeLabel(type: number) {
  return CI_SIGNAL_CLAIM_TYPES.find(([value]) => value === type)?.[1] ?? "Unknown claim type";
}

export const CI_SIGNAL_EXTRACTION_VERSION = "1.0.0";
export const CI_SIGNAL_SCHEMA_VERSION = "1.0.0";
export const CI_SIGNAL_INSTRUCTION_VERSION = "1.0.0";
export const CI_SIGNAL_OPERATION_TYPE = "signal_extraction";

/** Lowercased, punctuation-free, single-spaced form used for the exact-normalized match. */
export function normalizeSignalStatement(statement: string) {
  return statement
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
