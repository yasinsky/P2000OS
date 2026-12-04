import { workspaceDb } from "../../../../../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { MonthlyCapReachedError, assertWithinMonthlyCap } from "@/lib/monthly-cap";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function validRequestId(value: unknown): string {
  if (typeof value !== "string" || !REQUEST_ID.test(value)) throw new CiValidationError("Use a valid backfill request ID.", "BACKFILL_REQUEST_ID_INVALID", 400);
  return value;
}

/** Retrieve only: reading a saved backfill outcome never fetches a page or spends a capture credit. */
export async function GET(request: Request, context: { params: Promise<{ sourceId: string }> }) {
  try {
    const { sourceId } = await context.params;
    const requestId = validRequestId(new URL(request.url).searchParams.get("requestId"));
    return NextResponse.json(await getCompetitiveIntelligenceService().backfillResult(sourceId, requestId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

// POST { run: false } counts what would be captured; { run: true, requestId } captures one batch.
export async function POST(request: Request, context: { params: Promise<{ sourceId: string }> }) {
  try {
    const { sourceId } = await context.params;
    const body = await request.json().catch(() => ({})) as { run?: unknown; requestId?: unknown };
    const service = getCompetitiveIntelligenceService();
    if (body.run !== true) return NextResponse.json(await service.previewBackfill(sourceId));
    const requestId = body.requestId === undefined ? undefined : validRequestId(body.requestId);
    // A replay reads the saved outcome; it never spends credits, so the monthly cap applies to new runs only.
    if (requestId) {
      const saved = await service.backfillResult(sourceId, requestId);
      if (saved.status !== "not_started") return NextResponse.json(saved);
    }
    await assertWithinMonthlyCap(workspaceDb());
    return NextResponse.json(await service.runBackfill(sourceId, { requestId }));
  } catch (error) {
    if (error instanceof MonthlyCapReachedError) return NextResponse.json({ error: error.message }, { status: 409 });
    return ciErrorResponse(error);
  }
}
