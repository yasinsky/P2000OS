import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { proposeRegulationsFromStatements } from "@/lib/competitive-intelligence/partner-server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Reads statements about compliance and standards and proposes regulation names the patterns miss, for review. */
export async function POST() {
  try {
    return NextResponse.json(await proposeRegulationsFromStatements(), { status: 200 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
