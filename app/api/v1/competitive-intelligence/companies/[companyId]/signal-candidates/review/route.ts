import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { refreshLinksAfterWrite } from "@/lib/competitive-intelligence/partner-server";
import { reviewSignalSets } from "@/lib/competitive-intelligence/signal-server";

export const dynamic = "force-dynamic";

/** Applies the decision lists of several signal sets at once: { sets: [{ setId, decisions }] }. Each set is applied as if it were reviewed on its own. */
export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    const result = await reviewSignalSets(companyId, body.sets);
    return NextResponse.json({ ...result, ...(await refreshLinksAfterWrite(companyId)) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
