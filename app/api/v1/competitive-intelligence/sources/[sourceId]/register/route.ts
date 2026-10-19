import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

/** Source register edits: grade override, register note, monitoring state. */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ sourceId: string }> },
) {
  try {
    const { sourceId } = await context.params;
    const body = await readRequestObject(request);
    const source = await getCompetitiveIntelligenceService().updateSourceRegister(sourceId, body);
    return NextResponse.json({ source });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
