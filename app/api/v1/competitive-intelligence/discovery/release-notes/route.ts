import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { parseOrigin } from "@/lib/competitive-intelligence/discovery/server";
import { proposeReleaseNotesFor } from "@/lib/competitive-intelligence/discovery/release-notes-wiring";

export const dynamic = "force-dynamic";

/** Searches for one company's release notes and parks the result for the person to confirm. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (typeof body.companyId !== "string" || !body.companyId) throw new CiValidationError("Choose a company.", "COMPANY_REQUIRED");
    const result = await proposeReleaseNotesFor(body.companyId, { origin: parseOrigin(body.origin), refresh: body.refresh === true });
    return NextResponse.json(result);
  } catch (error) {
    return ciErrorResponse(error);
  }
}
