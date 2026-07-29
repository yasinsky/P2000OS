import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const category = url.searchParams.get("category") || undefined;
    const includeResolved = url.searchParams.get("status") === "all";
    return NextResponse.json({
      counts: await getCiRepository().getIssueCounts(),
      issues: await getCiRepository().listOperationalIssues({
        category,
        includeResolved,
      }),
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
