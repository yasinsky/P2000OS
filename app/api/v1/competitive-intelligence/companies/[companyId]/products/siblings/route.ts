import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { findSiblingProductsFor } from "@/lib/competitive-intelligence/support-site-wiring";

export const dynamic = "force-dynamic";

/** POST { url }: pages beside a product page a person added, named like products and not yet on the profile. Read-only. */
export async function POST(request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    return NextResponse.json({ companyId, ...(await findSiblingProductsFor(companyId, String(body.url ?? ""))) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
