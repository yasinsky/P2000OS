import { MAX_CHAT_STATEMENTS } from "../chat-coverage";
import { deriveStatements, evidenceIdOf, withoutDismissed } from "../statements";
import { knowledgeCompanyIds, toScopeCompany } from "../scope";
import type { D1CompetitiveIntelligenceRepository } from "./repository";
import { CiValidationError } from "./types";

/** Reconstruct the exact client selection from eligible stored evidence, never client text. */
export async function resolveChatSelection(body: Record<string, unknown>, repository: D1CompetitiveIntelligenceRepository) {
  if (!Array.isArray(body.statementIds) || body.statementIds.some((id) => typeof id !== "string" || !evidenceIdOf(id))) {
    throw new CiValidationError("Select valid stored statements before asking a question.", "CHAT_STATEMENTS_INVALID", 400);
  }
  if (body.statementIds.length > MAX_CHAT_STATEMENTS) {
    throw new CiValidationError(`Select at most ${MAX_CHAT_STATEMENTS} statements; the request was not sent to AI.`, "CHAT_INPUT_LIMIT", 400);
  }
  if (body.scope !== undefined && body.scope !== null && typeof body.scope !== "string") {
    throw new CiValidationError("Company scope must be a URL scope value.", "CHAT_SCOPE_INVALID", 400);
  }
  const requested = [...new Set(body.statementIds.filter((id): id is string => typeof id === "string"))];
  if (body.marketContext !== undefined && typeof body.marketContext !== "boolean") throw new CiValidationError("Choose whether to include regulatory market context.", "CHAT_MARKET_CONTEXT_INVALID", 400);
  const evidenceIds = [...new Set(requested.map(evidenceIdOf).filter((id): id is string => Boolean(id)))];
  const companies = await repository.listCompanies();
  const companyIds = knowledgeCompanyIds(typeof body.scope === "string" ? body.scope : undefined, companies.map(toScopeCompany), body.marketContext !== false);
  const sources = evidenceIds.length ? await repository.listStatementSources({ evidenceIds, companyIds, limit: MAX_CHAT_STATEMENTS }) : [];
  const wanted = new Set(requested);
  const statements = withoutDismissed(deriveStatements(sources), await repository.listDismissedStatementIds(evidenceIds)).filter((statement) => wanted.has(statement.id));
  if (statements.length !== requested.length) {
    throw new CiValidationError("Some selected statements are unavailable or outside the company scope. Refresh and select again; no AI request was made.", "CHAT_SELECTION_CHANGED", 409);
  }
  const byId = new Map(statements.map((statement) => [statement.id, statement]));
  return { companies, statements: requested.map((id) => byId.get(id)!) };
}
