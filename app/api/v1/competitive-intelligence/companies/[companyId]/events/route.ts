import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

import { getEventRepository } from "@/lib/competitive-intelligence/events-repository";

/** Every event of one company in all states, including rejected and superseded rows. */
export async function GET(_request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json({ events: await getEventRepository().listEventHistory(companyId) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** Manual event entry; an optional source URL is collected and becomes the citation. */
export async function POST(request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    const result = await getEventService().createManualEvent(companyId, await readRequestObject(request));
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
