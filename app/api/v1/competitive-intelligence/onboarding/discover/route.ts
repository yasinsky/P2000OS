import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";

export const dynamic = "force-dynamic";

// POST { seeds?: string[] } → one bounded competitor_discovery operation (at most 8 provider queries).
// Seeds are competitors the person already knows; they steer the searches and the ranking.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request).catch(() => ({}));
    return NextResponse.json(await getOnboardingService().discover(body), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
