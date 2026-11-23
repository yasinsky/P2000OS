import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { decidePartnerProposal } from "@/lib/competitive-intelligence/partner-server";

export const dynamic = "force-dynamic";

/** Accepts or rejects a proposed partner. Only a proposal can be decided. */
export async function POST(
  request: Request,
  context: { params: Promise<{ partnerId: string }> },
) {
  try {
    const { partnerId } = await context.params;
    const body = await readRequestObject(request);
    return NextResponse.json(await decidePartnerProposal(partnerId, body.decision), { status: 200 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
