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
    const service = getCompetitiveIntelligenceService();
    const result = Object.hasOwn(body, "logoUrl")
      ? await service.updateCompanyLogo(companyId, body)
      : Object.hasOwn(body, "dataSources")
        ? await service.updateCompanyDataSources(companyId, body)
        : await service.updateCompany(companyId, body);
    return NextResponse.json(result);
  } catch (error) {
    return ciErrorResponse(error);
  }
}
