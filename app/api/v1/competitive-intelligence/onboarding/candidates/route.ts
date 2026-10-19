import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ candidates: await getOnboardingService().listCandidates() });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
