import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

// Counts of decisions that live outside the operations queue. Partners is null when the read failed.
export async function GET() {
  try {
    const partners = await getCiRepository().entities.proposedPartnerCounts().catch(() => null);
    return NextResponse.json({ partners });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
