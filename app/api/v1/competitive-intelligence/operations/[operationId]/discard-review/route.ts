import { NextResponse } from "next/server";
import {
  ciErrorResponse,
  readRequestObject,
} from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ operationId: string }> },
) {
  try {
    const { operationId } = await context.params;
    return NextResponse.json(
      await getCompetitiveIntelligenceService().discardAwaitingReview(
        operationId,
        await readRequestObject(request),
      ),
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}
