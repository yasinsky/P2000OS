import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { proposePartnersForCompany } from "@/lib/competitive-intelligence/partner-server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Reads the company's partnership, acquisition and affiliation statements and proposes partner names for review. */
export async function POST(
  _request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json(await proposePartnersForCompany(companyId), { status: 200 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
