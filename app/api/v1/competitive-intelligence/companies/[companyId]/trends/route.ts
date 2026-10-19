import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

/** Synthesises trends from this company's accepted events (readiness-gated). */
export async function POST(_request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json(await getEventService().synthesizeTrends(companyId), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
