import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ companyId: string; scanId: string }> },
) {
  try {
    const { companyId, scanId } = await context.params;
    const result =
      await getCompetitiveIntelligenceService().retryCompanyProfileAnalysis(
        companyId,
        scanId,
      );
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
