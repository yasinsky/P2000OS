import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { refreshLinksAfterWrite } from "@/lib/competitive-intelligence/partner-server";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

/** Applies the shared review decision list to one event candidate set. */
export async function POST(request: Request, context: { params: Promise<{ companyId: string; setId: string }> }) {
  try {
    const { companyId, setId } = await context.params;
    const result = await getEventService().reviewEventCandidates(companyId, setId, await readRequestObject(request));
    // Newly accepted events link to products and partners now; the decision stands if linking fails.
    return NextResponse.json({ ...result, ...(await refreshLinksAfterWrite(companyId)) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
