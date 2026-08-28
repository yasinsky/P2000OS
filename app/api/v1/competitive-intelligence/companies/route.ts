import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({
      companies: await getCiRepository().listCompanies({ includeArchived: true }),
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const scanRequested = body.scan === true || body.scan === "true";
    if (
      scanRequested &&
      (typeof body.websiteUrl !== "string" || !body.websiteUrl.trim())
    ) {
      throw new CiValidationError(
        "Confirm a public official website before using Save & scan.",
        "COMPANY_WEBSITE_REQUIRED",
      );
    }
    const service = getCompetitiveIntelligenceService();
    const company = await service.createCompany(body);
    const scan = scanRequested
      ? await service.scanCompanyProfile(company.id, "initial")
      : null;
    return NextResponse.json({
      company,
      scan,
      status: scan && typeof scan === "object" && "status" in scan ? scan.status : "saved",
    }, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
