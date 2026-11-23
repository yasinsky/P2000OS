import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { scansPerMonthChange } from "@/lib/competitive-intelligence/adaptive-cadence";
import { loadScanRecommendations } from "@/lib/competitive-intelligence/scan-recommendation-server";

export const dynamic = "force-dynamic";

/** What adaptive scan frequency would change for each enabled source. Report only: nothing is written and no source is scanned differently. */
export async function GET() {
  try {
    const items = await loadScanRecommendations();
    return NextResponse.json({ mode: "log_only", scansPerMonthChange: scansPerMonthChange(items), items });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
