import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { MAX_SENTIMENT_STATEMENTS, SENTIMENT_BATCH_SIZE, isSentiment } from "@/lib/statement-sentiment";
import { classifyStatements } from "@/lib/statement-sentiment-run";
import { deriveStatements, evidenceIdOf, type Statement } from "@/lib/statements";

export const dynamic = "force-dynamic";

// The server re-derives statements from stored evidence; client-sent text is never trusted.
async function statementsFor(ids: string[]): Promise<Statement[]> {
  const evidenceIds = [...new Set(ids.map(evidenceIdOf).filter((id): id is string => Boolean(id)))];
  if (!evidenceIds.length) return [];
  const wanted = new Set(ids);
  return deriveStatements(await getCiRepository().listStatementSources({ evidenceIds })).filter((statement) => wanted.has(statement.id));
}

function idList(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string"))].slice(0, 400) : [];
}

// POST { statementIds, dryRun? }: label the statements that have no label yet.
// dryRun only counts them, so the confirm step can say what will run.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const repository = getCiRepository();
    const statements = await statementsFor(idList(body.statementIds));
    const existing = await repository.getStatementSentiments(statements.map((statement) => statement.key));
    const pending = statements.filter((statement) => !existing[statement.key]).slice(0, MAX_SENTIMENT_STATEMENTS);
    if (body.dryRun === true || body.dryRun === "true") {
      return NextResponse.json({ pending: pending.length, batches: Math.ceil(pending.length / SENTIMENT_BATCH_SIZE), alreadyLabelled: statements.length - pending.length });
    }
    const run = await classifyStatements(pending);
    await repository.saveStatementSentiments(
      pending.filter((statement) => run.labelled.has(statement.key)).map((statement) => {
        const result = run.labelled.get(statement.key)!;
        return { key: statement.key, evidenceId: statement.evidenceId, label: result.label, source: "ai" as const, confidence: result.confidence, taskId: result.taskId };
      }),
      new Date().toISOString(),
    );
    const labels = Object.fromEntries(pending.filter((statement) => run.labelled.has(statement.key)).map((statement) => {
      const result = run.labelled.get(statement.key)!;
      return [statement.id, { label: result.label, source: "ai", confidence: result.confidence }];
    }));
    return NextResponse.json({ labelled: run.labelled.size, unresolved: run.unresolved, reason: run.reason, labels });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

// PUT { statementId, label }: a person's label (or null to remove it).
export async function PUT(request: Request) {
  try {
    const body = await readRequestObject(request);
    const statementId = typeof body.statementId === "string" ? body.statementId : "";
    const [statement] = await statementsFor(statementId ? [statementId] : []);
    if (!statement) throw new CiValidationError("The statement could not be found.", "STATEMENT_NOT_FOUND", 404);
    const repository = getCiRepository();
    if (body.label === null) {
      await repository.clearStatementSentiment(statement.key);
      return NextResponse.json({ statementId, label: null });
    }
    if (!isSentiment(body.label)) throw new CiValidationError("Choose positive, neutral, negative or mixed.", "SENTIMENT_INVALID", 400);
    await repository.saveStatementSentiments([{ key: statement.key, evidenceId: statement.evidenceId, label: body.label, source: "user", confidence: null, taskId: null }], new Date().toISOString());
    return NextResponse.json({ statementId, label: body.label, source: "user" });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
