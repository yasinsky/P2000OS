import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

// This UI mutation inherits the private Sites access boundary. The scheduler-
// compatible sibling endpoint additionally requires a server-only API key.
export async function POST() {
  try {
    return NextResponse.json({
      results: await getCompetitiveIntelligenceService().scanDueSources(10),
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

