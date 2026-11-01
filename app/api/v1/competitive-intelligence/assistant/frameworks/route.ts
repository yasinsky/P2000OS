import { NextResponse } from "next/server";
import { getDossierRepository } from "@/lib/competitive-intelligence/dossier-server";
import { FRAMEWORK_TEMPLATES, MAX_FRAMEWORK_COMPANIES } from "@/lib/competitive-intelligence/framework-format";
import { frameworkMaterial, runFramework } from "@/lib/competitive-intelligence/frameworks";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// POST { template, companyIds, axes? }: the first company is the SWOT subject. Nothing is stored.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const template = FRAMEWORK_TEMPLATES.find((item) => item === body.template);
    if (!template) throw new CiValidationError("Choose a supported template.", "FRAMEWORK_TEMPLATE_INVALID", 400);
    const ids = Array.isArray(body.companyIds) ? [...new Set(body.companyIds.filter((id): id is string => typeof id === "string"))] : [];
    if (!ids.length || ids.length > MAX_FRAMEWORK_COMPANIES) {
      throw new CiValidationError(`Choose between 1 and ${MAX_FRAMEWORK_COMPANIES} companies.`, "FRAMEWORK_SUBSET_INVALID", 400);
    }
    const repository = getCiRepository();
    const dossiers = getDossierRepository();
    const companies = await Promise.all(ids.map((id) => repository.getCompany(id)));
    const now = new Date();
    const materials = await Promise.all(companies.map(async (company) => {
      if (!company || company.status !== "active") throw new CiValidationError("A chosen company is no longer available.", "COMPANY_NOT_FOUND", 404);
      return frameworkMaterial(await dossiers.loadInputs(company), now);
    }));
    const axes = body.axes && typeof body.axes === "object" ? body.axes as Record<string, unknown> : {};
    return NextResponse.json(await runFramework({ template, materials, axes: { x: String(axes.x ?? ""), y: String(axes.y ?? "") } }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
