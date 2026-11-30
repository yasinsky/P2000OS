import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

/** Verified links of one event, and reviewed events that could be linked to it (suggestions, never stored). */
export async function GET(_request: Request, context: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await context.params;
    return NextResponse.json(await getEventService().eventLinks(eventId));
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** A reviewer verifies that another reviewed event is connected to this one. */
export async function POST(request: Request, context: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await context.params;
    return NextResponse.json(await getEventService().verifyEventLink(eventId, await readRequestObject(request)), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** Removes a verified link. The events themselves are untouched. */
export async function DELETE(request: Request, context: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await context.params;
    const body = await readRequestObject(request);
    return NextResponse.json(await getEventService().removeEventLink(eventId, typeof body.linkId === "string" ? body.linkId : ""));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
