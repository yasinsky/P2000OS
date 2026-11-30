import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

/** Merges a duplicate event (body.mergeId) into this one. Both stay in the history; the duplicate is retired. */
export async function POST(request: Request, context: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await context.params;
    return NextResponse.json(await getEventService().mergeEvents(eventId, await readRequestObject(request)), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
