import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

/** Which pages appeared or disappeared on this source between its last two captures. Read-only. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ sourceId: string }> },
) {
  try {
    const { sourceId } = await context.params;
    return NextResponse.json(await getCompetitiveIntelligenceService().pageListChange(sourceId));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
