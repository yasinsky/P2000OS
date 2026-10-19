import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getEventRepository } from "@/lib/competitive-intelligence/events-repository";

export const dynamic = "force-dynamic";

/** One event with its supersession chain (newest first) and the row that replaced it, if any. */
export async function GET(_request: Request, context: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await context.params;
    const repository = getEventRepository();
    const event = await repository.getEvent(eventId);
    if (!event) return NextResponse.json({ error: "Event not found.", code: "EVENT_NOT_FOUND" }, { status: 404 });
    const [chain, replacement] = await Promise.all([
      repository.getSupersessionChain(eventId),
      event.supersededById ? repository.getEvent(event.supersededById) : Promise.resolve(null),
    ]);
    return NextResponse.json({ event, chain, replacement });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
