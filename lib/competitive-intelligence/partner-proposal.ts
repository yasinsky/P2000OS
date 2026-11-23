import type { AiReasoningRouter } from "../ai-routing/router";
import { CI_PROFILE_SCAN_QUOTA_SCOPE } from "../ai-routing/quota-advisor";
import { PARTNER_RELATIONSHIPS, validatePartnerCandidates, type PartnerCandidate, type PartnerRejection, type PartnerStatement } from "./partner-candidates";
import { CI_MODULE_ID, CiValidationError, type CiCompany } from "./types";

/**
 * Proposes the organisations a company names in its partnership, acquisition, affiliation,
 * funding and customer statements. The model only reads statements already stored and returns
 * names; each name is kept only if it appears, as written, in the statement it cites, and it
 * becomes a partner only when a person accepts it.
 */

export const PARTNER_PROPOSAL_VERSION = "1.0.0";
export const PARTNER_STATEMENT_LIMIT = 40;

export const partnerOutputSchema = {
  type: "object",
  required: ["partners"],
  additionalProperties: false,
  properties: {
    partners: {
      type: "array",
      maxItems: 60,
      items: {
        type: "object",
        required: ["name", "relationship", "statementType", "statementId", "confidence", "rationale"],
        additionalProperties: false,
        properties: {
          name: { type: "string", maxLength: 80 },
          relationship: { type: "string", enum: [...PARTNER_RELATIONSHIPS] },
          statementType: { type: "string", enum: ["knowledge_item", "event", "signal"] },
          statementId: { type: "string" },
          confidence: { type: "integer", minimum: 0, maximum: 100 },
          rationale: { type: "string", maxLength: 300 },
        },
      },
    },
  },
} as const;

export const PARTNER_INSTRUCTIONS = [
  "Each statement is about the company named in company.name.",
  "Return the other organisation a statement names when it says the company partnered with it, was invested in by it, invested in it, acquired it, was acquired by it, integrates with it, or has it as a customer.",
  "name must be copied exactly as written in the statement. Do not return the company itself, people, products, regulators, standards bodies or places.",
  "relationship is one of: partner, investor, customer, integration, acquisition, other.",
  "Cite the statement with statementType and statementId exactly as supplied.",
  "Return an empty partners array when no statement names another organisation. Provide concise rationale only, never chain-of-thought.",
].join(" ");

export interface PartnerStore {
  listPartnerStatements(company: { id: string; name: string }, limit?: number): Promise<PartnerStatement[]>;
  knownPartnerNames(companyIds: string[]): Promise<Map<string, Set<string>>>;
  proposePartners(candidates: PartnerCandidate[], id: () => string, now: string): Promise<number>;
}

export interface PartnerProposalResult {
  status: "proposed" | "nothing_to_read" | "unresolved";
  statementsRead: number;
  /** New proposals stored. */
  proposed: number;
  /** Names the model returned that failed the text check or were already on record. */
  rejected: PartnerRejection[];
  reason?: string;
}

export async function runPartnerProposal(
  companyId: string,
  dependencies: {
    store: PartnerStore;
    getCompany: (id: string) => Promise<CiCompany | null>;
    router?: AiReasoningRouter | null;
    resolveRouter?: () => AiReasoningRouter;
    now?: () => Date;
    id?: () => string;
  },
): Promise<PartnerProposalResult> {
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const company = await dependencies.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status === "archived") throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
  const unresolved = (reason: string, statementsRead = 0): PartnerProposalResult => ({ status: "unresolved", statementsRead, proposed: 0, rejected: [], reason });

  const statements = await dependencies.store.listPartnerStatements(company, PARTNER_STATEMENT_LIMIT);
  if (!statements.length) return { status: "nothing_to_read", statementsRead: 0, proposed: 0, rejected: [] };

  let router: AiReasoningRouter | null | undefined = dependencies.router;
  if (router === undefined) {
    try {
      router = dependencies.resolveRouter?.() ?? null;
    } catch {
      router = null;
    }
  }
  if (!router) return unresolved("No eligible AI model is configured, so partners were not proposed.", statements.length);

  try {
    const workflowId = `ci-partners-${company.id}-${now().getTime()}`;
    const result = await router.execute<Record<string, unknown>, { partners: unknown[] }>({
      taskId: id(),
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      frameworkId: CI_PROFILE_SCAN_QUOTA_SCOPE,
      workflowId,
      workflowContext: { workflowId, stepName: "company-partners", stepNumber: 1, totalExpectedSteps: 1, workflowCostLimitUsd: 0.1 },
      taskKind: "extraction",
      input: {
        company: { name: company.name },
        statements: statements.map((statement) => ({ statementType: statement.type, statementId: statement.id, text: statement.text })),
      },
      instructions: PARTNER_INSTRUCTIONS,
      outputFormat: "structured",
      outputSchema: partnerOutputSchema,
      qualityTier: "standard",
      expectedOutputTokens: 1_500,
      latencyPreference: "background",
      dataSensitivity: "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.05,
      maxLatencyMs: 120_000,
      validation: {
        schema: partnerOutputSchema,
        requiredFields: ["partners"],
        // No named organisation is a valid answer.
        requireNonEmpty: false,
        customValidator: (output) => (Array.isArray((output as { partners?: unknown })?.partners) ? { passed: true } : { passed: false, message: "partners must be an array." }),
      },
      metadata: { company_id: company.id, extraction_scope: "partner_proposals", instruction_version: PARTNER_PROPOSAL_VERSION },
    });
    if (result.status !== "completed" && result.status !== "completed_with_warnings") {
      return unresolved(result.unresolvedReason ?? "No eligible AI model could complete the partner proposal.", statements.length);
    }
    const known = await dependencies.store.knownPartnerNames([company.id]);
    const checked = validatePartnerCandidates(result.output?.partners ?? [], { statements, known });
    const proposed = await dependencies.store.proposePartners(checked.candidates, id, now().toISOString());
    return { status: "proposed", statementsRead: statements.length, proposed, rejected: checked.rejected };
  } catch (error) {
    if (error instanceof CiValidationError) throw error;
    return unresolved("The partner proposal stopped before it finished. Try again.", statements.length);
  }
}
