import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ insightId: string }> },
) {
  try {
    const { insightId } = await context.params;
    const body = await readRequestObject(request);
    const status = body.status === "active" ? "active" : body.status === "dismissed" ? "dismissed" : null;
    if (!status) {
      throw new CiValidationError("Status must be active or dismissed.");
    }
    await getCompetitiveIntelligenceService().setInsightStatus(insightId, status);
    return NextResponse.json({ updated: true });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

