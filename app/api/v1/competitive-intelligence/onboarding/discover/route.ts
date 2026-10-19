import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";

export const dynamic = "force-dynamic";

// POST → one bounded competitor_discovery operation (at most 8 provider queries).
export async function POST() {
  try {
    return NextResponse.json(await getOnboardingService().discover(), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
