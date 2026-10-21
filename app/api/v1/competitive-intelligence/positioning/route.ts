import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getPositioningService } from "@/lib/competitive-intelligence/positioning-server";

export const dynamic = "force-dynamic";

/** The positioning axes, candidate axes, per-company eligibility and suggested positions. */
export async function GET() {
  try {
    return NextResponse.json(await getPositioningService().state());
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** PUT { xSlug, ySlug }: choose the two axes the map uses. */
export async function PUT(request: Request) {
  try {
    return NextResponse.json(await getPositioningService().selectAxes(await readRequestObject(request)));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
