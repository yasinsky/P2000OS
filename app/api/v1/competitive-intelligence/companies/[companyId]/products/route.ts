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
    const body = await readRequestObject(request);
    // add_many: several products at once (the sibling pages found beside one a person added), each validated like a single add.
    const inputs = body.action === "add_many"
      ? (Array.isArray(body.products) ? body.products.slice(0, 30) : []).map((item) => parseProductAction({ ...(item && typeof item === "object" ? item as Record<string, unknown> : {}), action: "add" }))
      : [parseProductAction(body)];
    if (!inputs.length) throw new CiValidationError("Choose at least one product to add.", "PRODUCT_ACTION_INVALID", 400);
    const repository = getCiRepository();
    const company = await repository.getCompany(companyId);
    if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
    if (company.status !== "active") throw new CiValidationError("Archived companies are read-only. Restore the company to edit its products.", "COMPANY_ARCHIVED", 409);
    for (const input of inputs) await applyProductAction(repository.db, companyId, input);
    // Hidden, renamed or added products change which statements link to them.
    return NextResponse.json({ companyId, action: body.action, url: inputs[0]!.url, count: inputs.length, ...(await refreshLinksAfterWrite(companyId)) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
