import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// POST { action: "add", scan?: boolean } | { action: "ignore", reason?: string } | { action: "restore" }
export async function POST(
  request: Request,
  context: { params: Promise<{ candidateId: string }> },
) {
  try {
    const { candidateId } = await context.params;
    const body = await readRequestObject(request);
    const service = getOnboardingService();
    if (body.action === "add") return NextResponse.json(await service.addCandidate(candidateId, body));
    if (body.action === "ignore") return NextResponse.json(await service.ignoreCandidate(candidateId, body));
    if (body.action === "restore") return NextResponse.json(await service.restoreCandidate(candidateId));
    throw new CiValidationError("Action must be add, ignore or restore.", "INVALID_CANDIDATE_ACTION");
  } catch (error) {
    return ciErrorResponse(error);
  }
}
