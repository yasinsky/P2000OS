import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { parseOrigin } from "@/lib/competitive-intelligence/discovery/server";
import { proposeGatedDownloadsFor } from "@/lib/competitive-intelligence/discovery/gated-downloads-wiring";

export const dynamic = "force-dynamic";

/** On demand: looks through one company's customer and resource pages for its top downloadable content. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (typeof body.companyId !== "string" || !body.companyId) throw new CiValidationError("Choose a company.", "COMPANY_REQUIRED");
    return NextResponse.json(await proposeGatedDownloadsFor(body.companyId, { origin: parseOrigin(body.origin), refresh: body.refresh === true }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
