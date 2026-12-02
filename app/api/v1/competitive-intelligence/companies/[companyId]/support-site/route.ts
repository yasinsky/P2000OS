import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { readSupportSiteFor } from "@/lib/competitive-intelligence/support-site-wiring";

export const dynamic = "force-dynamic";

/** POST { url? }: reads the company's help center and lists the products and features it documents on the profile. */
export async function POST(request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request).catch(() => ({} as Record<string, unknown>));
    const url = typeof body.url === "string" && body.url.trim() ? body.url.trim() : null;
    return NextResponse.json({ companyId, ...(await readSupportSiteFor(companyId, url)) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
