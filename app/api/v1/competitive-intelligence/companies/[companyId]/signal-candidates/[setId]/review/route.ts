import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { refreshLinksAfterWrite } from "@/lib/competitive-intelligence/partner-server";
import { reviewSignalSet } from "@/lib/competitive-intelligence/signal-server";

export const dynamic = "force-dynamic";

/** Applies the shared decision list to a signal candidate set (setId is the signal_extraction operation id). */
export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string; setId: string }> },
) {
  try {
    const { companyId, setId } = await context.params;
    const body = await readRequestObject(request);
    const result = await reviewSignalSet(companyId, setId, body.decisions ?? []);
    // Newly accepted signals link to products and partners now; the decision stands if linking fails.
    return NextResponse.json({ ...result, ...(await refreshLinksAfterWrite(companyId)) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
