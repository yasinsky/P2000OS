import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ candidateId: string }> }) {
  try {
    const { candidateId } = await params;
    return NextResponse.json(await getCompetitiveIntelligenceService().decideSourceCandidate(candidateId, await readRequestObject(request)));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
