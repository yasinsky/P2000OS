import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

/** "Find events in evidence": runs one event_extraction operation. */
export async function POST(_request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json(await getEventService().extractEvents(companyId), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
