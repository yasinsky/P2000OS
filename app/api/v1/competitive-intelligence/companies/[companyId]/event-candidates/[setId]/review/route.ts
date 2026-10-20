import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

/** Applies the shared review decision list to one event candidate set. */
export async function POST(request: Request, context: { params: Promise<{ companyId: string; setId: string }> }) {
  try {
    const { companyId, setId } = await context.params;
    return NextResponse.json(await getEventService().reviewEventCandidates(companyId, setId, await readRequestObject(request)));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
