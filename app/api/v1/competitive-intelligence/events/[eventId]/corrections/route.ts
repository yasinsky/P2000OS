import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

/** A correction is a new event that supersedes this one; the original stays in history. */
export async function POST(request: Request, context: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await context.params;
    return NextResponse.json(await getEventService().correctEvent(eventId, await readRequestObject(request)), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
