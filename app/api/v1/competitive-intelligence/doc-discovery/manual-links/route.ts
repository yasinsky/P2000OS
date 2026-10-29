import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { DocDiscoveryError, registrableDomain } from "@/lib/competitive-intelligence/doc-discovery/domain";
import { getDocDiscoveryServices } from "@/lib/competitive-intelligence/doc-discovery/server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const company = await getCiRepository().getCompany(String(body.companyId ?? ""));
    if (!company?.websiteUrl) throw new DocDiscoveryError("Company not found or has no website.", "COMPANY_NOT_FOUND", 404);
    const links = Array.isArray(body.links) ? body.links.map((link) => (typeof link === "string" ? { url: link } : { url: String((link as { url?: unknown }).url ?? ""), note: String((link as { note?: unknown }).note ?? "") || null })) : [];
    return NextResponse.json(await getDocDiscoveryServices().loop.addManualLinks({
      companyId: company.id, companyDomain: registrableDomain(new URL(company.websiteUrl).hostname), links,
      mode: body.mode === "structure_root" ? "structure_root" : "single_page", hypothesisId: typeof body.hypothesisId === "string" ? body.hypothesisId : undefined, initiator: "user",
    }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
