import { workspaceDb } from "../../../../../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { ciErrorResponse, validRequestId as sharedRequestId } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { MonthlyCapReachedError, assertWithinMonthlyCap } from "@/lib/monthly-cap";

export const dynamic = "force-dynamic";

const validRequestId = (value: unknown) => sharedRequestId(value, "BACKFILL_REQUEST_ID_INVALID", "Use a valid backfill request ID.");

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
    if (error instanceof MonthlyCapReachedError) return NextResponse.json({ error: error.message, code: "MONTHLY_CAP_REACHED" }, { status: 409 });
    return ciErrorResponse(error);
  }
}
