import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { researchUndecidedNames } from "@/lib/competitive-intelligence/partner-server";

export const dynamic = "force-dynamic";

// One web search per undecided name that has no explanation yet, up to the batch limit, started by a person.
export async function POST() {
  try {
    return NextResponse.json(await researchUndecidedNames());
  } catch (error) {
    return ciErrorResponse(error);
  }
}
