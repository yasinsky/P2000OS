import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getPositioningService } from "@/lib/competitive-intelligence/positioning-server";

export const dynamic = "force-dynamic";

/** POST { decision: accept | adjust | reject, x?, y?, reasonCode? } on one company's pending suggestion. */
export async function POST(request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json(await getPositioningService().decide(companyId, await readRequestObject(request)));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
