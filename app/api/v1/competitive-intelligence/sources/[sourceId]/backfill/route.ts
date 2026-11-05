import { workspaceDb } from "../../../../../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { MonthlyCapReachedError, assertWithinMonthlyCap } from "@/lib/monthly-cap";

export const dynamic = "force-dynamic";

// POST { run: false } counts what would be captured; { run: true } captures one batch.
export async function POST(request: Request, context: { params: Promise<{ sourceId: string }> }) {
  try {
    const { sourceId } = await context.params;
    const body = await request.json().catch(() => ({})) as { run?: unknown };
    const service = getCompetitiveIntelligenceService();
    if (body.run !== true) return NextResponse.json(await service.previewBackfill(sourceId));
    await assertWithinMonthlyCap(workspaceDb());
    return NextResponse.json(await service.runBackfill(sourceId));
  } catch (error) {
    if (error instanceof MonthlyCapReachedError) return NextResponse.json({ error: error.message }, { status: 409 });
    return ciErrorResponse(error);
  }
}
