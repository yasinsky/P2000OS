import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { DiscoveryTransitionError } from "@/lib/competitive-intelligence/discovery/repository";
import { decideLookalikeFor } from "@/lib/competitive-intelligence/discovery/release-notes-wiring";

export const dynamic = "force-dynamic";

/** "This site is another organisation" (reject) or "this is ours after all" (restore), remembered for the company. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (typeof body.workstreamId !== "string" || typeof body.url !== "string" || !body.url.trim()) throw new CiValidationError("Choose an address.", "URL_REQUIRED");
    if (body.action !== "reject" && body.action !== "restore") throw new CiValidationError("Choose reject or restore.", "UNKNOWN_ACTION");
    return NextResponse.json({ workstream: await decideLookalikeFor(body.workstreamId, body.url.trim(), body.action) });
  } catch (error) {
    if (error instanceof DiscoveryTransitionError) return ciErrorResponse(new CiValidationError(error.message, "TRANSITION_NOT_ALLOWED", 409));
    return ciErrorResponse(error);
  }
}
