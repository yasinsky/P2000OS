import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

/** Buying-stage correction: changes the stage classification and records feedback; evidence is untouched. */
export async function POST(
  request: Request,
  context: { params: Promise<{ evidenceId: string }> },
) {
  try {
    const { evidenceId } = await context.params;
    const body = await readRequestObject(request);
    const slug = typeof body.slug === "string" && body.slug.trim() ? body.slug.trim() : null;
    const reason = typeof body.reason === "string" ? body.reason : null;
    await getCompetitiveIntelligenceService().correctEvidenceStage(evidenceId, slug, reason);
    return NextResponse.json({ updated: true });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
