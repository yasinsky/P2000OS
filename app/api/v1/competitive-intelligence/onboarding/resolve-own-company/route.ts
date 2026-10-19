import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";

export const dynamic = "force-dynamic";

// POST { name?, websiteUrl? } → proposed identity. Never saves: Confirm calls the
// companies create endpoint with isSelf: true.
export async function POST(request: Request) {
  try {
    return NextResponse.json(await getOnboardingService().resolveOwnCompany(await readRequestObject(request)));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
