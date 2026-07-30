import { NextResponse } from "next/server";
import {
  ciErrorResponse,
  readRequestObject,
} from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import type { CiProfileScanTrigger } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    if (!await getCiRepository().getCompany(companyId)) {
      return NextResponse.json(
        { error: "Company not found.", code: "COMPANY_NOT_FOUND" },
        { status: 404 },
      );
    }
    return NextResponse.json({
      scans: await getCiRepository().listCompanyProfileScans(companyId),
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    const result = await getCompetitiveIntelligenceService().scanCompanyProfile(
      companyId,
      String(body.trigger ?? "manual") as CiProfileScanTrigger,
      body,
    );
    return NextResponse.json(result, { status: result.idempotent ? 200 : 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
