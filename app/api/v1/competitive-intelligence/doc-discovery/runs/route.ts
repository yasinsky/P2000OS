import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { DocDiscoveryError, registrableDomain } from "@/lib/competitive-intelligence/doc-discovery/domain";
import { getDocDiscoveryServices } from "@/lib/competitive-intelligence/doc-discovery/server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const companyId = new URL(request.url).searchParams.get("companyId") ?? "";
    if (!companyId) throw new DocDiscoveryError("companyId is required.", "COMPANY_REQUIRED");
    return NextResponse.json(await getDocDiscoveryServices().store.listForCompany(companyId));
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** One loop iteration (map + read) or, with `refresh: true`, a snapshot diff refresh. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const company = await getCiRepository().getCompany(String(body.companyId ?? ""));
    if (!company) throw new DocDiscoveryError("Company not found.", "COMPANY_NOT_FOUND", 404);
    if (!company.websiteUrl) throw new DocDiscoveryError("The company has no website to relate documentation hosts to.", "COMPANY_WEBSITE_MISSING", 422);
    const { loop } = getDocDiscoveryServices();
    const input = {
      companyId: company.id, companyDomain: registrableDomain(new URL(company.websiteUrl).hostname), rootUrl: String(body.rootUrl ?? ""),
      sourceId: typeof body.sourceId === "string" ? body.sourceId : null, initiator: "user", force: body.force === true,
    };
    return NextResponse.json(body.refresh === true ? await loop.refresh(input) : await loop.run(input));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
