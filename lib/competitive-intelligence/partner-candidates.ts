import { isMatchableName, matchEntities, normalizeEntityName } from "./entity-match";

/**
 * Checks partner names a model proposed from stored statements. A name is accepted as a
 * candidate only if it appears, as written, in the statement it is attributed to: the model
 * proposes, the text decides, and a person accepts. Nothing is repaired, only rejected.
 */

export const PARTNER_RELATIONSHIPS = ["partner", "investor", "customer", "integration", "acquisition", "other"] as const;
export type PartnerRelationship = (typeof PARTNER_RELATIONSHIPS)[number];

export type PartnerStatementType = "signal" | "event" | "knowledge_item";

export interface PartnerStatement {
  type: PartnerStatementType;
  id: string;
  companyId: string;
  companyName: string;
  text: string;
}

export interface PartnerCandidate {
  companyId: string;
  name: string;
  normalizedName: string;
  relationship: PartnerRelationship;
  statementType: PartnerStatementType;
  statementId: string;
  /** The statement text the name was found in. */
  excerpt: string;
  confidence: number;
  rationale: string;
}

export type PartnerRejectionCode =
  | "INVALID_CANDIDATE" | "INVALID_NAME" | "UNKNOWN_STATEMENT" | "NAME_NOT_IN_STATEMENT"
  | "IS_THE_COMPANY" | "UNKNOWN_RELATIONSHIP" | "INVALID_CONFIDENCE" | "ALREADY_KNOWN" | "DUPLICATE";

export interface PartnerRejection { index: number; code: PartnerRejectionCode; name: string | null }

export function validatePartnerCandidates(
  raw: unknown,
  input: {
    statements: PartnerStatement[];
    /** Normalized names already on record per company (proposed, accepted or rejected). */
    known: Map<string, Set<string>>;
  },
): { candidates: PartnerCandidate[]; rejected: PartnerRejection[] } {
  const result = { candidates: [] as PartnerCandidate[], rejected: [] as PartnerRejection[] };
  if (!Array.isArray(raw)) return result;
  const statements = new Map(input.statements.map((statement) => [`${statement.type}:${statement.id}`, statement]));
  const seen = new Set<string>();
  raw.slice(0, 200).forEach((item, index) => {
    const reject = (code: PartnerRejectionCode, name: string | null = null) => { result.rejected.push({ index, code, name }); };
    if (!item || typeof item !== "object") return reject("INVALID_CANDIDATE");
    const candidate = item as Record<string, unknown>;
    const name = typeof candidate.name === "string" ? candidate.name.replace(/\s+/g, " ").trim() : "";
    if (!name || name.length > 80 || !isMatchableName(name)) return reject("INVALID_NAME", name || null);
    const statement = typeof candidate.statementType === "string" && typeof candidate.statementId === "string"
      ? statements.get(`${candidate.statementType}:${candidate.statementId}`) : undefined;
    if (!statement) return reject("UNKNOWN_STATEMENT", name);
    if (!matchEntities(statement.text, [{ kind: "partner", id: "candidate", name }]).length) return reject("NAME_NOT_IN_STATEMENT", name);
    const normalizedName = normalizeEntityName(name);
    if (normalizedName === normalizeEntityName(statement.companyName)) return reject("IS_THE_COMPANY", name);
    if (typeof candidate.relationship !== "string" || !(PARTNER_RELATIONSHIPS as readonly string[]).includes(candidate.relationship)) return reject("UNKNOWN_RELATIONSHIP", name);
    const confidence = Number(candidate.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 100) return reject("INVALID_CONFIDENCE", name);
    if (input.known.get(statement.companyId)?.has(normalizedName)) return reject("ALREADY_KNOWN", name);
    const key = `${statement.companyId}:${normalizedName}`;
    if (seen.has(key)) return reject("DUPLICATE", name);
    seen.add(key);
    result.candidates.push({
      companyId: statement.companyId, name, normalizedName, relationship: candidate.relationship as PartnerRelationship,
      statementType: statement.type, statementId: statement.id, excerpt: statement.text.slice(0, 500),
      confidence: Math.round(confidence), rationale: typeof candidate.rationale === "string" ? candidate.rationale.slice(0, 300) : "",
    });
  });
  return result;
}
