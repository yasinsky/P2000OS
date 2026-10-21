import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getPositioningService } from "@/lib/competitive-intelligence/positioning-server";

export const dynamic = "force-dynamic";

/** Asks the model to place each company with enough accepted signals on the selected axes. */
export async function POST() {
  try {
    return NextResponse.json(await getPositioningService().suggest(), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
