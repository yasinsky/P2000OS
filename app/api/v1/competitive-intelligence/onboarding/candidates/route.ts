import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ candidates: await getOnboardingService().listCandidates() });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

// POST { candidateIds: string[] } → bulk add through the normal create path. Scans are started by the client, per company.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    return NextResponse.json(await getOnboardingService().addCandidates(body.candidateIds));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
