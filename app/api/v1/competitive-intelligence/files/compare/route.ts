import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { refineFindingsWithAi } from "@/lib/dataset-files-compare-ai";
import { compareDraft, reviewImpact } from "@/lib/dataset-files-compare-server";

export const dynamic = "force-dynamic";

// POST { companyId, markdown, ai?, aiConsent? }: compare an unsaved draft with what the app knows about the
// company. Deterministic and read-only by default. `ai: true` is a separate opt-in that needs `aiConsent: true`.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const companyId = typeof body.companyId === "string" ? body.companyId : "";
    const markdown = typeof body.markdown === "string" ? body.markdown : "";
    if (!companyId || !markdown.trim() || markdown.length > 1_000_000) throw new CiValidationError("Choose a company and provide the text to compare.", "COMPARE_INPUT_INVALID", 400);
    if (!(await getCiRepository().getCompany(companyId))) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    if (body.ai === true && body.aiConsent !== true) throw new CiValidationError("Confirm sending the compared excerpts to the AI provider before running AI comparison.", "AI_CONSENT_REQUIRED", 400);
    let { findings } = await compareDraft(companyId, markdown);
    if (body.ai === true) findings = await refineFindingsWithAi(findings);
    return NextResponse.json({ findings, impact: await reviewImpact(companyId, findings), by: body.ai === true ? "ai" : "deterministic" });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
