import { NextResponse } from "next/server";
import { applyIdentityPatch } from "@/lib/competitive-intelligence/company-identity";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

/** PATCH { aliases?, ownedDomains?, nameShared? }: the other names this company is known by, the other domains it owns, and whether its name is shared. A field left out keeps its value. */
export async function PATCH(request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    const repository = getCiRepository();
    const company = await repository.getCompany(companyId);
    if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
    if (company.status !== "active") throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
    const next = applyIdentityPatch({ aliases: company.aliases, ownedDomains: company.ownedDomains, nameShared: company.nameShared === true }, body);
    if (next.rejected.length) throw new CiValidationError(`These are not domains: ${next.rejected.slice(0, 3).join(", ")}. Enter a site such as example.com.`, "INVALID_DOMAIN", 400);
    await repository.updateCompanyIdentity(companyId, { aliases: next.aliases, ownedDomains: next.ownedDomains, nameShared: next.nameShared }, new Date().toISOString());
    return NextResponse.json({ companyId, aliases: next.aliases, ownedDomains: next.ownedDomains, nameShared: next.nameShared });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
