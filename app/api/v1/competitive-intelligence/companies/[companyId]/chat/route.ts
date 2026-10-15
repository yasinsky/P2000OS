import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { MAX_REGULATOR_QUESTION_CHARS, MAX_REGULATOR_STATEMENTS, answerRegulatorQuestion, searchOfficialChannels } from "@/lib/competitive-intelligence/regulator-chat";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { discoverCompanyProfileWithWebSearch } from "@/lib/competitive-intelligence/search-discovery-server";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { deriveStatements, withoutDismissed } from "@/lib/statements";

export const dynamic = "force-dynamic";

// POST { question, search? }: answers about one regulator from its collected evidence only.
// With search=true (after the person agreed) it searches the regulator's official channels
// instead and keeps the cited report as secondary evidence. The server derives every statement.
export async function POST(request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question || question.length > MAX_REGULATOR_QUESTION_CHARS) {
      throw new CiValidationError(`Ask a question of up to ${MAX_REGULATOR_QUESTION_CHARS} characters.`, "QUESTION_INVALID", 400);
    }
    const repository = getCiRepository();
    const company = await repository.getCompany(companyId);
    if (!company || company.category !== "industry_governance") {
      throw new CiValidationError("Regulator not found.", "REGULATOR_NOT_FOUND", 404);
    }
    if (company.status !== "active") {
      throw new CiValidationError("Restore the regulator before asking about it.", "ARCHIVED_COMPANY_READ_ONLY", 409);
    }
    if (body.search === true) {
      return NextResponse.json(await searchOfficialChannels(question, company, {
        discover: discoverCompanyProfileWithWebSearch,
        insertEvidence: (input) => repository.insertEvidence(input),
      }));
    }
    const evidence = await repository.listEvidence({ companyId, limit: 40 });
    const evidenceIds = evidence.map((item) => item.id);
    const sources = evidenceIds.length ? await repository.listStatementSources({ evidenceIds }) : [];
    const statements = withoutDismissed(
      deriveStatements(sources.filter((source) => source.companyId === companyId)),
      await repository.listDismissedStatementIds(evidenceIds),
    ).slice(0, MAX_REGULATOR_STATEMENTS);
    const updates = (await repository.listGovernanceUpdates()).filter((update) => update.companyId === companyId);
    return NextResponse.json(await answerRegulatorQuestion(question, {
      regulatorName: company.name,
      statements,
      updates,
      today: new Date().toISOString().slice(0, 10),
    }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
