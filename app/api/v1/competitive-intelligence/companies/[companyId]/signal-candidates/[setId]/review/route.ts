import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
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
    return NextResponse.json(await reviewSignalSet(companyId, setId, body.decisions ?? []));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
