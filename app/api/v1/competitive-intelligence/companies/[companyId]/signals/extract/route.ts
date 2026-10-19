import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { extractSignalsForCompany } from "@/lib/competitive-intelligence/signal-server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Runs signal extraction over the company's stored evidence (signal_extraction operation). */
export async function POST(
  _request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    const result = await extractSignalsForCompany(companyId);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
