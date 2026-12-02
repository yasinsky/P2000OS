import { NextResponse } from "next/server";
import { parseAliases, parseOwnedDomains } from "@/lib/competitive-intelligence/company-identity";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

/** Each entry may itself hold several values ("a.com, b.net"): split every one, so a list typed or pasted in one go is not read as one bad domain. */
const lines = (value: unknown, separators = /\r?\n|[,;]/): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : typeof value === "string" ? [value] : []).flatMap((item) => item.split(separators));

/** PATCH { aliases, ownedDomains }: the other names this company is known by and the other domains it owns. */
export async function PATCH(request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    const repository = getCiRepository();
    const company = await repository.getCompany(companyId);
    if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
    if (company.status !== "active") throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
    const { domains, rejected } = parseOwnedDomains(lines(body.ownedDomains));
    if (rejected.length) throw new CiValidationError(`These are not domains: ${rejected.slice(0, 3).join(", ")}. Enter a site such as example.com.`, "INVALID_DOMAIN", 400);
    const aliases = parseAliases(lines(body.aliases, /\r?\n/));
    const nameShared = body.nameShared === true;
    await repository.updateCompanyIdentity(companyId, { aliases, ownedDomains: domains, nameShared }, new Date().toISOString());
    return NextResponse.json({ companyId, aliases, ownedDomains: domains, nameShared });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
