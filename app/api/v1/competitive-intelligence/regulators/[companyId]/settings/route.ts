import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    return NextResponse.json(await getCompetitiveIntelligenceService().updateRegulatorSettings(companyId, body));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
