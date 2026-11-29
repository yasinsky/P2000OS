import { NextResponse } from "next/server";
import { applyProductAction, parseProductAction } from "@/lib/competitive-intelligence/company-product-overrides";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { refreshLinksAfterWrite } from "@/lib/competitive-intelligence/partner-server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// POST { action: "exclude" | "restore" | "edit" | "add", url, name?, tagline?, reason? }:
// manual curation of the company's products. Scans never overwrite it.
export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    const input = parseProductAction(await readRequestObject(request));
    const repository = getCiRepository();
    const company = await repository.getCompany(companyId);
    if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
    if (company.status !== "active") throw new CiValidationError("Archived companies are read-only. Restore the company to edit its products.", "COMPANY_ARCHIVED", 409);
    await applyProductAction(repository.db, companyId, input);
    // Hidden, renamed or added products change which statements link to them.
    return NextResponse.json({ companyId, action: input.action, url: input.url, ...(await refreshLinksAfterWrite(companyId)) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
