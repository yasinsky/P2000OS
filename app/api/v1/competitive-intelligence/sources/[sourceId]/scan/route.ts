import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function validRequestId(value: unknown): string {
  if (typeof value !== "string" || !REQUEST_ID.test(value)) throw new CiValidationError("Use a valid capture request ID.", "SCAN_REQUEST_ID_INVALID", 400);
  return value;
}

/** Retrieve only: reading a saved Capture outcome never scans or calls a provider. */
export async function GET(
  request: Request,
  context: { params: Promise<{ sourceId: string }> },
) {
  try {
    const { sourceId } = await context.params;
    const requestId = validRequestId(new URL(request.url).searchParams.get("requestId"));
    return NextResponse.json(await getCompetitiveIntelligenceService().sourceScanResult(sourceId, requestId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ sourceId: string }> },
) {
  try {
    const { sourceId } = await context.params;
    // Older callers send no body; a request ID makes a replay share one capture.
    const body = await request.json().catch(() => ({})) as { requestId?: unknown };
    const requestId = body.requestId === undefined ? undefined : validRequestId(body.requestId);
    return NextResponse.json(
      await getCompetitiveIntelligenceService().scanSource(sourceId, { userInitiated: true, requestId }),
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}
