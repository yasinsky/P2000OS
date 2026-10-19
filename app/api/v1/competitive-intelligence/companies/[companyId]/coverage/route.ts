import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getOnboardingService } from "@/lib/competitive-intelligence/onboarding-server";

export const dynamic = "force-dynamic";

// POST { sourceClass, decision: monitor|collect_once|ignore|needs_manual_access, reason? }
export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json(await getOnboardingService().decideSourceClass(companyId, await readRequestObject(request)));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
