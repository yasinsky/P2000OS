import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { getPositioningService } from "@/lib/competitive-intelligence/positioning-server";

export const dynamic = "force-dynamic";

/** Asks the model to place each company with enough accepted signals on the selected axes. */
export async function POST(request: Request) {
  try {
    const input = await readRequestObject(request);
    if (!Array.isArray(input.companyIds) || !input.companyIds.every((id): id is string => typeof id === "string") || typeof input.mapKey !== "string") throw new CiValidationError("Select the displayed companies and reload the map before requesting suggestions.", "POSITIONING_SCOPE_REQUIRED", 400);
    return NextResponse.json(await getPositioningService().suggest(input.companyIds, input.mapKey), { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
