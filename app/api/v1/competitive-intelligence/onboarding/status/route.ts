import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";

export const dynamic = "force-dynamic";

// GET → the five checks (recomputed from stored records) and the coverage grid.
export async function GET() {
  try {
    const service = getOnboardingService();
    const [status, coverage] = await Promise.all([service.status(), service.coverage()]);
    return NextResponse.json({ status, coverage });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
