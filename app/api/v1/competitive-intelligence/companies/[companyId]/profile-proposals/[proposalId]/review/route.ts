import { NextResponse } from "next/server";
import {
  ciErrorResponse,
  readRequestObject,
} from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string; proposalId: string }> },
) {
  try {
    const { companyId, proposalId } = await context.params;
    return NextResponse.json(
      await getCompetitiveIntelligenceService().reviewEvidenceProfileProposal(
        companyId,
        proposalId,
        await readRequestObject(request),
      ),
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}
