import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ insightId: string }> },
) {
  try {
    const { insightId } = await context.params;
    const body = await readRequestObject(request);
    return NextResponse.json(
      await getCompetitiveIntelligenceService().submitInsightFeedback(insightId, {
        helpful: body.helpful === true || body.helpful === "true",
        comment: typeof body.comment === "string" ? body.comment : undefined,
      }),
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}

