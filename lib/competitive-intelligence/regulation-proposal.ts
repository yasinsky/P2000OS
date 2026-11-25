import type { AiReasoningRouter } from "../ai-routing/router";
import { CI_PROFILE_SCAN_QUOTA_SCOPE } from "../ai-routing/quota-advisor";
import { matchEntities, normalizeEntityName } from "./entity-match";
import type { PartnerStatementType } from "./partner-candidates";
import { findRegulations, KNOWN_CERTIFICATION_NAMES, KNOWN_FORMAT_NAMES, KNOWN_REGULATION_NAMES, regulationSlug, type RegulationKind } from "./regulation-candidates";
import { CI_MODULE_ID } from "./types";

/**
 * Proposes the regulations, standards, taxonomies and filing formats companies say they support
 * or comply with, for the names the patterns in regulation-candidates.ts miss. The model only
 * reads statements already stored and returns names; each is kept only if it appears, as written,
 * in the statement it cites, and it counts as a regulation only when a person tracks it.
 */

export const REGULATION_PROPOSAL_VERSION = "1.0.0";
export const REGULATION_STATEMENT_LIMIT = 60;

export interface RegulationStatement {
  type: PartnerStatementType;
  id: string;
  companyId: string;
  companyName: string;
  text: string;
}

export interface RegulationProposal {
  slug: string;
  name: string;
  /** A regulation, standard or taxonomy is tracked as a regulation; an output or filing format as a format. */
  kind: RegulationKind;
  companyId: string;
  statementType: PartnerStatementType;
  statementId: string;
  excerpt: string;
  confidence: number;
  rationale: string;
}

export type RegulationRejectionCode =
  | "INVALID_CANDIDATE" | "INVALID_NAME" | "UNKNOWN_STATEMENT" | "NAME_NOT_IN_STATEMENT"
  | "IS_THE_COMPANY" | "INVALID_CONFIDENCE" | "INVALID_CATEGORY" | "ALREADY_DECIDED" | "ALREADY_CANDIDATE" | "VARIANT_OF_KNOWN" | "DUPLICATE";

export interface RegulationRejection { index: number; code: RegulationRejectionCode; name: string | null }

export const regulationOutputSchema = {
  type: "object",
  required: ["regulations"],
  additionalProperties: false,
  properties: {
    regulations: {
      type: "array",
      maxItems: 40,
      items: {
        type: "object",
        required: ["name", "category", "statementType", "statementId", "confidence", "rationale"],
        additionalProperties: false,
        properties: {
          name: { type: "string", maxLength: 80 },
          category: { type: "string", enum: ["regulation", "taxonomy", "format", "certification"] },
          statementType: { type: "string", enum: ["knowledge_item", "event", "signal"] },
          statementId: { type: "string" },
          confidence: { type: "integer", minimum: 0, maximum: 100 },
          rationale: { type: "string", maxLength: 300 },
        },
      },
    },
  },
} as const;

export const REGULATION_INSTRUCTIONS = [
  "Each statement is made by the company named in its companyName.",
  "Return a regulation, directive, accounting or reporting standard, taxonomy, filing format or certification a statement says the company supports, complies with, files in or prepares customers for.",
  "name must be copied exactly as written in the statement, as short as the statement writes it (an acronym if that is what it uses).",
  "category is regulation (a law, directive or standard the product's features support), taxonomy (a reporting taxonomy or filing scheme such as KVK or SBR), format (an output or filing file format such as PDF, XHTML or iXBRL) or certification (a security or quality certification or audit report the company holds, such as ISO 27001 or SOC 2).",
  "knownNames lists names already on record. When a statement names one of them, or a longer wording of one, do not return it; return only names that are genuinely different.",
  "Do not return the company itself, products, partners, regulators or standards bodies as organisations, people, places, or general topics such as 'compliance' or 'sustainability reporting'.",
  "Cite the statement with statementType and statementId exactly as supplied.",
  "Return an empty regulations array when no statement names one. Provide concise rationale only, never chain-of-thought.",
].join(" ");

export function validateRegulationProposals(
  raw: unknown,
  input: {
    statements: RegulationStatement[];
    /** Slugs a person already tracked or ignored. */
    decided: ReadonlySet<string>;
    /** Names already on record (decided or built in); a proposal that only rewords one is folded into it. */
    knownNames?: string[];
  },
): { proposals: RegulationProposal[]; rejected: RegulationRejection[] } {
  const result = { proposals: [] as RegulationProposal[], rejected: [] as RegulationRejection[] };
  if (!Array.isArray(raw)) return result;
  const statements = new Map(input.statements.map((statement) => [`${statement.type}:${statement.id}`, statement]));
  const seen = new Set<string>();
  raw.slice(0, 100).forEach((item, index) => {
    const reject = (code: RegulationRejectionCode, name: string | null = null) => { result.rejected.push({ index, code, name }); };
    if (!item || typeof item !== "object") return reject("INVALID_CANDIDATE");
    const candidate = item as Record<string, unknown>;
    const name = typeof candidate.name === "string" ? candidate.name.replace(/\s+/g, " ").trim() : "";
    const slug = regulationSlug(name);
    if (name.length < 2 || name.length > 80 || !slug) return reject("INVALID_NAME", name || null);
    const statement = typeof candidate.statementType === "string" && typeof candidate.statementId === "string"
      ? statements.get(`${candidate.statementType}:${candidate.statementId}`) : undefined;
    if (!statement) return reject("UNKNOWN_STATEMENT", name);
    if (!matchEntities(statement.text, [{ kind: "regulation", id: "candidate", name }]).length) return reject("NAME_NOT_IN_STATEMENT", name);
    if (normalizeEntityName(name) === normalizeEntityName(statement.companyName)) return reject("IS_THE_COMPANY", name);
    const confidence = Number(candidate.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 100) return reject("INVALID_CONFIDENCE", name);
    if (input.decided.has(slug)) return reject("ALREADY_DECIDED", name);
    // The patterns already list this one; proposing it again would only duplicate the row.
    if (findRegulations(statement.text).some((found) => found.slug === slug)) return reject("ALREADY_CANDIDATE", name);
    if (seen.has(slug)) return reject("DUPLICATE", name);
    // A longer wording of a name already on record, or of an earlier proposal, is the same thing.
    if (rewords(name, [...(input.knownNames ?? []), ...result.proposals.map((proposal) => proposal.name)])) return reject("VARIANT_OF_KNOWN", name);
    const category = candidate.category;
    if (category !== "regulation" && category !== "taxonomy" && category !== "format" && category !== "certification") return reject("INVALID_CATEGORY", name);
    seen.add(slug);
    result.proposals.push({
      slug, name, kind: category === "format" ? "format" : category === "certification" ? "certification" : "regulation", companyId: statement.companyId, statementType: statement.type, statementId: statement.id,
      excerpt: statement.text.slice(0, 500), confidence: Math.round(confidence),
      rationale: typeof candidate.rationale === "string" ? candidate.rationale.slice(0, 300) : "",
    });
  });
  return result;
}

/** Whether a name contains another name, whole words and in order ("Article 8 taxonomies" contains "Article 8"). */
function rewords(name: string, others: string[]): boolean {
  const own = normalizeEntityName(name).split(" ");
  return others.some((other) => {
    const target = normalizeEntityName(other).split(" ");
    if (!target[0] || target.join(" ") === own.join(" ")) return false;
    for (let start = 0; start + target.length <= own.length; start += 1) if (target.every((word, offset) => own[start + offset] === word)) return true;
    return false;
  });
}

export interface RegulationStore {
  listRegulationStatements(limit?: number): Promise<RegulationStatement[]>;
  decidedRegulationSlugs(): Promise<Set<string>>;
  decidedRegulationNames?(): Promise<string[]>;
  proposeRegulations(proposals: RegulationProposal[], now: string): Promise<number>;
}

export interface RegulationProposalResult {
  status: "proposed" | "nothing_to_read" | "unresolved";
  statementsRead: number;
  proposed: number;
  rejected: RegulationRejection[];
  reason?: string;
}

export async function runRegulationProposal(dependencies: {
  store: RegulationStore;
  router?: AiReasoningRouter | null;
  resolveRouter?: () => AiReasoningRouter;
  now?: () => Date;
  id?: () => string;
}): Promise<RegulationProposalResult> {
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const unresolved = (reason: string, statementsRead = 0): RegulationProposalResult => ({ status: "unresolved", statementsRead, proposed: 0, rejected: [], reason });

  const statements = await dependencies.store.listRegulationStatements(REGULATION_STATEMENT_LIMIT);
  if (!statements.length) return { status: "nothing_to_read", statementsRead: 0, proposed: 0, rejected: [] };
  const knownNames = [...new Set([...KNOWN_REGULATION_NAMES, ...KNOWN_FORMAT_NAMES, ...KNOWN_CERTIFICATION_NAMES, ...(await dependencies.store.decidedRegulationNames?.() ?? [])])];

  let router: AiReasoningRouter | null | undefined = dependencies.router;
  if (router === undefined) {
    try { router = dependencies.resolveRouter?.() ?? null; } catch { router = null; }
  }
  if (!router) return unresolved("No eligible AI model is configured, so regulations were not proposed.", statements.length);

  try {
    const workflowId = `ci-regulations-${now().getTime()}`;
    const result = await router.execute<Record<string, unknown>, { regulations: unknown[] }>({
      taskId: id(),
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      frameworkId: CI_PROFILE_SCAN_QUOTA_SCOPE,
      workflowId,
      workflowContext: { workflowId, stepName: "regulation-proposals", stepNumber: 1, totalExpectedSteps: 1, workflowCostLimitUsd: 0.1 },
      taskKind: "extraction",
      input: { knownNames, statements: statements.map((statement) => ({ statementType: statement.type, statementId: statement.id, companyName: statement.companyName, text: statement.text })) },
      instructions: REGULATION_INSTRUCTIONS,
      outputFormat: "structured",
      outputSchema: regulationOutputSchema,
      // The standard tier stops at 30 s, which 60 statements outrun; the cost cap below still bounds the call.
      qualityTier: "high",
      expectedOutputTokens: 1_500,
      latencyPreference: "background",
      dataSensitivity: "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.05,
      maxLatencyMs: 120_000,
      validation: {
        schema: regulationOutputSchema,
        requiredFields: ["regulations"],
        // No named regulation is a valid answer.
        requireNonEmpty: false,
        customValidator: (output) => (Array.isArray((output as { regulations?: unknown })?.regulations) ? { passed: true } : { passed: false, message: "regulations must be an array." }),
      },
      metadata: { extraction_scope: "regulation_proposals", instruction_version: REGULATION_PROPOSAL_VERSION },
    });
    if (result.status !== "completed" && result.status !== "completed_with_warnings") {
      return unresolved(result.unresolvedReason ?? "No eligible AI model could complete the regulation proposal.", statements.length);
    }
    const checked = validateRegulationProposals(result.output?.regulations ?? [], { statements, decided: await dependencies.store.decidedRegulationSlugs(), knownNames });
    const proposed = await dependencies.store.proposeRegulations(checked.proposals, now().toISOString());
    return { status: "proposed", statementsRead: statements.length, proposed, rejected: checked.rejected };
  } catch {
    return unresolved("The regulation proposal stopped before it finished. Try again.", statements.length);
  }
}
