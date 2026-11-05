import { workspaceDb } from "../../../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { isCreditProvider, readCreditPlans, saveCreditPlan, type CreditPlan } from "@/lib/provider-credits";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ plans: await readCreditPlans(workspaceDb()) });
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null) as { provider?: unknown; plan?: CreditPlan | null } | null;
  if (!body || !isCreditProvider(body.provider) || body.plan === undefined) {
    return NextResponse.json({ error: "Send a provider and its plan, or null to remove the plan." }, { status: 400 });
  }
  try {
    return NextResponse.json({ plans: await saveCreditPlan(workspaceDb(), body.provider, body.plan) });
  } catch (error) {
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
