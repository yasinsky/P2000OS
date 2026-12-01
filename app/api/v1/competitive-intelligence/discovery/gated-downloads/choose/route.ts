import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { DiscoveryTransitionError } from "@/lib/competitive-intelligence/discovery/repository";
import { chooseDownloadsFor } from "@/lib/competitive-intelligence/discovery/gated-downloads-wiring";

export const dynamic = "force-dynamic";

/** The person chose up to three downloads: files without a sign-up are saved now, the rest wait for a manual step. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const urls = Array.isArray(body.urls) ? body.urls.filter((url): url is string => typeof url === "string") : [];
    if (typeof body.workstreamId !== "string" || !urls.length) throw new CiValidationError("Choose at least one download.", "NOTHING_CHOSEN");
    return NextResponse.json({ workstream: await chooseDownloadsFor(body.workstreamId, urls) });
  } catch (error) {
    if (error instanceof DiscoveryTransitionError) return ciErrorResponse(new CiValidationError(error.message, "TRANSITION_NOT_ALLOWED", 409));
    return ciErrorResponse(error);
  }
}
