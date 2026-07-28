import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ evidenceId: string }> },
) {
  try {
    const { evidenceId } = await context.params;
    const body = await readRequestObject(request);
    const slugs = Array.isArray(body.slugs)
      ? body.slugs.map(String)
      : typeof body.slugs === "string"
        ? body.slugs.split(",").map((item) => item.trim()).filter(Boolean)
        : [];
    await getCompetitiveIntelligenceService().correctEvidenceClassifications(
      evidenceId,
      slugs,
    );
    return NextResponse.json({ updated: true });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

