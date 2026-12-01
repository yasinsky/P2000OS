import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { DiscoveryTransitionError } from "@/lib/competitive-intelligence/discovery/repository";
import { confirmReleaseNotesFor } from "@/lib/competitive-intelligence/discovery/release-notes-wiring";

export const dynamic = "force-dynamic";

/** The person chose a candidate (or typed an address): it becomes a source checked monthly. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (typeof body.workstreamId !== "string" || typeof body.url !== "string" || !body.url.trim()) {
      throw new CiValidationError("Choose an address to monitor.", "URL_REQUIRED");
    }
    return NextResponse.json({ workstream: await confirmReleaseNotesFor(body.workstreamId, body.url.trim()) });
  } catch (error) {
    if (error instanceof DiscoveryTransitionError) return ciErrorResponse(new CiValidationError(error.message, "TRANSITION_NOT_ALLOWED", 409));
    return ciErrorResponse(error);
  }
}
