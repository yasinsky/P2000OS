import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { refreshLinksForCompany } from "@/lib/competitive-intelligence/partner-server";

export const dynamic = "force-dynamic";

/** Rewrites the links from the company's signals, events and knowledge items to its products and accepted partners. No model is called. */
export async function POST(
  _request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json(await refreshLinksForCompany(companyId), { status: 200 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
