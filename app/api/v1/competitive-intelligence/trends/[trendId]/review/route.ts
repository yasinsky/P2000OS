import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ trendId: string }> }) {
  try {
    const { trendId } = await context.params;
    return NextResponse.json(await getEventService().reviewTrend(trendId, await readRequestObject(request)));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
