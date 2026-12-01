import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { applyPersonAction, getDiscoveryRepository } from "@/lib/competitive-intelligence/discovery/server";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ workstreamId: string }> }) {
  try {
    const { workstreamId } = await context.params;
    const repository = getDiscoveryRepository();
    const workstream = await repository.get(workstreamId);
    if (!workstream) throw new CiValidationError("This workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
    return NextResponse.json({ workstream, events: await repository.events(workstreamId), evidence: await repository.evidenceFor(workstreamId) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** Person actions: dismiss (with reason), snooze, reopen, retry. */
export async function POST(request: Request, context: { params: Promise<{ workstreamId: string }> }) {
  try {
    const { workstreamId } = await context.params;
    const body = await readRequestObject(request);
    return NextResponse.json({ workstream: await applyPersonAction(workstreamId, body.action, { dismissedReason: body.reason }) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
