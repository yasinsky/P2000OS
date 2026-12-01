import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { parseOrigin } from "@/lib/competitive-intelligence/discovery/server";
import { proposeCustomerCasesFor } from "@/lib/competitive-intelligence/discovery/customer-cases-wiring";

export const dynamic = "force-dynamic";

/** Looks for one company's customer-stories directory and parks what it finds for the person to confirm. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (typeof body.companyId !== "string" || !body.companyId) throw new CiValidationError("Choose a company.", "COMPANY_REQUIRED");
    return NextResponse.json(await proposeCustomerCasesFor(body.companyId, { origin: parseOrigin(body.origin), refresh: body.refresh === true }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
