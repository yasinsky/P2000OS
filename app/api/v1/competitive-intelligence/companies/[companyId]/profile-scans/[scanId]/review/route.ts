import { NextResponse } from "next/server";
import {
  ciErrorResponse,
  readRequestObject,
} from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string; scanId: string }> },
) {
  try {
    const { companyId, scanId } = await context.params;
    const result =
      await getCompetitiveIntelligenceService().reviewCompanyProfileScan(
        companyId,
        scanId,
        await readRequestObject(request),
      );
    return NextResponse.json(result);
  } catch (error) {
    return ciErrorResponse(error);
  }
}
