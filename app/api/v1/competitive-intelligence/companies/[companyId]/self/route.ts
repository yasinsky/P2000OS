import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// POST { isSelf: boolean }: mark this company as Self, or clear the mark.
export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    const repository = getCiRepository();
    const company = await repository.getCompany(companyId);
    if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
    if (company.status !== "active") throw new CiValidationError("Archived companies cannot be Self.", "COMPANY_ARCHIVED", 409);
    const isSelf = body.isSelf === true || body.isSelf === "true";
    await repository.setSelfCompany(isSelf ? companyId : null);
    return NextResponse.json({ companyId, isSelf });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
