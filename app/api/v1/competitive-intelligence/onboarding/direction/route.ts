import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";

export const dynamic = "force-dynamic";

// POST { regulated?: boolean, seeds?: string[] } → what the person told setup about their market.
export async function POST(request: Request) {
  try {
    return NextResponse.json(await getOnboardingService().saveDirection(await readRequestObject(request)));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
