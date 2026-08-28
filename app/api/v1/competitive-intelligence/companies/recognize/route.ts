import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { recognizeOrganisationWithTelemetry } from "@/lib/competitive-intelligence/recognition-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    return NextResponse.json(await recognizeOrganisationWithTelemetry(body));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
