import { NextResponse } from "next/server";
import { MAX_CHAT_STATEMENTS, MAX_QUESTION_CHARS, answerEvidenceQuestion } from "@/lib/competitive-intelligence/evidence-chat";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { deriveStatements, evidenceIdOf, withoutDismissed } from "@/lib/statements";

export const dynamic = "force-dynamic";

// POST { question, statementIds }: answers from exactly those statements. The
// server re-derives them from stored evidence; client-sent text is never trusted.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question || question.length > MAX_QUESTION_CHARS) {
      throw new CiValidationError(`Ask a question of up to ${MAX_QUESTION_CHARS} characters.`, "QUESTION_INVALID", 400);
    }
    const requested = Array.isArray(body.statementIds)
      ? [...new Set(body.statementIds.filter((id): id is string => typeof id === "string"))].slice(0, MAX_CHAT_STATEMENTS)
      : [];
    const evidenceIds = [...new Set(requested.map(evidenceIdOf).filter((id): id is string => Boolean(id)))];
    const repository = getCiRepository();
    const sources = evidenceIds.length ? await repository.listStatementSources({ evidenceIds }) : [];
    const wanted = new Set(requested);
    const statements = withoutDismissed(deriveStatements(sources), await repository.listDismissedStatementIds(evidenceIds))
      .filter((statement) => wanted.has(statement.id));
    return NextResponse.json(await answerEvidenceQuestion(question, statements));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
