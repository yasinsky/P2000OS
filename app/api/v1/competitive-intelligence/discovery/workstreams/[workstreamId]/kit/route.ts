import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { isAdmin } from "@/lib/workspace/server";
import { peekKitFor, startKitFor, syncKitFor } from "@/lib/competitive-intelligence/discovery/kit-wiring";

export const dynamic = "force-dynamic";

/** What the kit looks like now. Read-only: nothing is fetched or saved. Members get `available: false`. */
export async function GET(_request: Request, context: { params: Promise<{ workstreamId: string }> }) {
  try {
    if (!isAdmin()) return NextResponse.json({ available: false, reason: "admin_only" });
    const { workstreamId } = await context.params;
    return NextResponse.json({ available: true, ...(await peekKitFor(workstreamId)) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** `start` makes the tagged address; `sync` reads what arrived, saves the email and the file, and moves the workstream on. */
export async function POST(request: Request, context: { params: Promise<{ workstreamId: string }> }) {
  try {
    const { workstreamId } = await context.params;
    const body = await readRequestObject(request);
    if (body.action === "start") return NextResponse.json(await startKitFor(workstreamId));
    if (body.action === "sync") return NextResponse.json(await syncKitFor(workstreamId));
    throw new CiValidationError("This action is not available.", "UNKNOWN_ACTION");
  } catch (error) {
    return ciErrorResponse(error);
  }
}
