import { NextResponse } from "next/server";
import {
  ciErrorResponse,
  readRequestObject,
} from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ evidenceId: string }> },
) {
  try {
    const { evidenceId } = await context.params;
    return NextResponse.json(
      await getCompetitiveIntelligenceService().proposeProfileUpdate(
        evidenceId,
        await readRequestObject(request),
      ),
      { status: 201 },
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}
