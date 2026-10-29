import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { DocDiscoveryError } from "@/lib/competitive-intelligence/doc-discovery/domain";
import { getDocDiscoveryServices } from "@/lib/competitive-intelligence/doc-discovery/server";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ hypothesisId: string }> }) {
  try {
    const { hypothesisId } = await context.params;
    const found = await getDocDiscoveryServices().store.getHypothesis(hypothesisId);
    if (!found) throw new DocDiscoveryError("Hypothesis not found.", "HYPOTHESIS_NOT_FOUND", 404);
    return NextResponse.json(found);
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** Actions: approve | collect | test | review (decision accept|reject|edit). Collection requires prior approval. */
export async function POST(request: Request, context: { params: Promise<{ hypothesisId: string }> }) {
  try {
    const { hypothesisId } = await context.params;
    const body = await readRequestObject(request);
    const { loop } = getDocDiscoveryServices();
    switch (body.action) {
      case "approve":
        return NextResponse.json(await loop.approve({ hypothesisId, by: "user", removePageIds: Array.isArray(body.removePageIds) ? body.removePageIds.map(String) : [] }));
      case "collect": return NextResponse.json(await loop.collect(hypothesisId));
      case "test": return NextResponse.json(await loop.test(hypothesisId));
      case "review":
        return NextResponse.json(await loop.review({
          hypothesisId, by: "user", decision: body.decision === "reject" ? "reject" : body.decision === "edit" ? "edit" : "accept",
          reason: typeof body.reason === "string" ? body.reason : null, note: typeof body.note === "string" ? body.note : null,
          mode: body.mode === "monitored" ? "monitored" : "collect_once", statement: typeof body.statement === "string" ? body.statement : undefined,
        }));
      default: throw new DocDiscoveryError("Unknown action.", "UNKNOWN_ACTION");
    }
  } catch (error) {
    return ciErrorResponse(error);
  }
}
