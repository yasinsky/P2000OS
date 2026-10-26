import { NextResponse } from "next/server";
import { MAX_CHAT_STATEMENTS, MAX_QUESTION_CHARS, READING_TASKS, answerEvidenceQuestion } from "@/lib/competitive-intelligence/evidence-chat";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { deriveStatements, evidenceIdOf, withoutDismissed } from "@/lib/statements";
import { scopedCompanyIds, toScopeCompany } from "@/lib/scope";

export const dynamic = "force-dynamic";

// POST { question, statementIds }: answers from exactly those statements. The
// server re-derives them from stored evidence; client-sent text is never trusted.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const task = READING_TASKS.find((item) => item === (body.task ?? "question"));
    if (!task) throw new CiValidationError("Choose a supported reading task.", "CHAT_TASK_INVALID", 400);
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question || question.length > MAX_QUESTION_CHARS) {
      throw new CiValidationError(`Ask a question of up to ${MAX_QUESTION_CHARS} characters.`, "QUESTION_INVALID", 400);
    }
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
    const evidenceIds = [...new Set(requested.map(evidenceIdOf).filter((id): id is string => Boolean(id)))];
    const repository = getCiRepository();
    const companies = await repository.listCompanies();
    const companyIds = scopedCompanyIds(typeof body.scope === "string" ? body.scope : undefined, companies.map(toScopeCompany));
    const sources = evidenceIds.length ? await repository.listStatementSources({ evidenceIds, companyIds, limit: MAX_CHAT_STATEMENTS }) : [];
    const wanted = new Set(requested);
    const statements = withoutDismissed(deriveStatements(sources), await repository.listDismissedStatementIds(evidenceIds))
      .filter((statement) => wanted.has(statement.id));
    if (statements.length !== requested.length) {
      throw new CiValidationError("Some selected statements are unavailable or outside the company scope. Refresh and select again; no AI request was made.", "CHAT_SELECTION_CHANGED", 409);
    }
    const byId = new Map(statements.map((statement) => [statement.id, statement]));
    return NextResponse.json(await answerEvidenceQuestion(question, requested.map((id) => byId.get(id)!), { task }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
