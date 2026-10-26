import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { discoverCompanyProfileWithWebSearch } from "@/lib/competitive-intelligence/search-discovery-server";
import { prepareReadingCapture, searchEvidenceGap } from "@/lib/competitive-intelligence/gap-search";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { knowledgeCompanyIds, toScopeCompany } from "@/lib/scope";
import { deriveStatements, withoutDismissed } from "@/lib/statements";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (body.scope !== undefined && typeof body.scope !== "string") throw new CiValidationError("Choose a valid company scope.", "SEARCH_SCOPE_INVALID", 400);
    if (body.marketContext !== undefined && typeof body.marketContext !== "boolean") throw new CiValidationError("Choose whether to include regulatory market context.", "SEARCH_SCOPE_INVALID", 400);
    const repository = getCiRepository();
    const companies = await repository.listCompanies();
    const ids = knowledgeCompanyIds(typeof body.scope === "string" ? body.scope : undefined, companies.map(toScopeCompany), body.marketContext !== false);
    const company = companies.find((item) => item.id === body.companyId && item.status === "active" && ids.includes(item.id));
    if (!company) throw new CiValidationError("Choose an active organisation included by the company scope and regulatory-context setting.", "SEARCH_COMPANY_INVALID", 400);
    if (body.action === "search") {
      if (body.approved !== true) throw new CiValidationError("Confirm the public query and provider search before continuing.", "SEARCH_APPROVAL_REQUIRED", 400);
      if (typeof body.question !== "string") throw new CiValidationError("Enter a public search question.", "SEARCH_QUESTION_INVALID", 400);
      return NextResponse.json(await searchEvidenceGap(body.question, company, { discover: discoverCompanyProfileWithWebSearch }));
    }
    if (body.action === "prepare") {
      if (typeof body.url !== "string") throw new CiValidationError("Choose a public result URL.", "SEARCH_URL_REQUIRED", 400);
      return NextResponse.json({ draft: await prepareReadingCapture(body.url, company.id) });
    }
    if (body.action === "capture") {
      if (body.shareWithDataset !== true) throw new CiValidationError("Confirm adding the reviewed public page to the app dataset.", "DATASET_SHARING_REQUIRED", 400);
      if (typeof body.originalUrl !== "string" || !body.originalUrl.trim()) throw new CiValidationError("The captured source needs its original URL.", "SEARCH_URL_REQUIRED", 400);
      const result = await getCompetitiveIntelligenceService().capturePlainText({
        companyId: company.id, title: body.title, content: body.content, originalUrl: body.originalUrl,
      });
      const sources = await repository.listStatementSources({ evidenceIds: [result.evidenceId], companyIds: [company.id], limit: 1 });
      const statements = withoutDismissed(deriveStatements(sources), await repository.listDismissedStatementIds([result.evidenceId]));
      return NextResponse.json({ ...result, sources, statements }, { status: 201 });
    }
    throw new CiValidationError("Choose search, prepare or capture.", "SEARCH_ACTION_INVALID", 400);
  } catch (error) {
    return ciErrorResponse(error);
  }
}
