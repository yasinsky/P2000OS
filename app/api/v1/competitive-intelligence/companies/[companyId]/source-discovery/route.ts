import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { discoverCompanySources } from "@/lib/competitive-intelligence/source-discovery-wiring";

export const dynamic = "force-dynamic";

/** "Find official sources": polite, identity-checked discovery for one company. */
export async function POST(_request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json(await discoverCompanySources(companyId), { status: 200 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
