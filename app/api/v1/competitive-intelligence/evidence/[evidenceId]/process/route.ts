import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ evidenceId: string }> },
) {
  try {
    const { evidenceId } = await context.params;
    return NextResponse.json(
      await getCompetitiveIntelligenceService().analyzeEvidence(evidenceId, { signal: request.signal }),
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}

