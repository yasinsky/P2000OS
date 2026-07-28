import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json(
      await getCompetitiveIntelligenceService().generateBrief(companyId),
      { status: 201 },
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}

