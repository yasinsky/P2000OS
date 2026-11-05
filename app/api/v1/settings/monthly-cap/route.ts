import { workspaceDb } from "../../../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { readMonthlyCap, saveMonthlyCap } from "@/lib/monthly-cap";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await readMonthlyCap(workspaceDb()));
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null) as { capUsd?: unknown } | null;
  if (!body || !(body.capUsd === null || typeof body.capUsd === "number")) {
    return NextResponse.json({ error: "Send capUsd as a number, or null to remove the cap." }, { status: 400 });
  }
  try {
    return NextResponse.json(await saveMonthlyCap(workspaceDb(), body.capUsd));
  } catch (error) {
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
