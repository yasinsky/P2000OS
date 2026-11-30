import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ sourceId: string }> },
) {
  try {
    const { sourceId } = await context.params;
    return NextResponse.json(
      await getCompetitiveIntelligenceService().scanSource(sourceId, { userInitiated: true }),
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}

