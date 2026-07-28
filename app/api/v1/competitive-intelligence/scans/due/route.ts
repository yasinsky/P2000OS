import { NextResponse } from "next/server";
import { isValidIngestionKey } from "@/lib/api-auth";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const configured =
    process.env.COMPETITIVE_INTELLIGENCE_API_KEY ??
    process.env.INGESTION_API_KEY;
  const supplied =
    request.headers.get("x-api-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return isValidIngestionKey(configured, supplied);
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") ?? 10);
    return NextResponse.json({
      results: await getCompetitiveIntelligenceService().scanDueSources(limit),
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

