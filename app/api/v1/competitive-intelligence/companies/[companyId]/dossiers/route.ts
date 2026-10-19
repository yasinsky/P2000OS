import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getDossierRepository, getDossierService } from "@/lib/competitive-intelligence/dossier-server";

export const dynamic = "force-dynamic";

/** Versions of a company's dossier, newest first. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    return NextResponse.json({ dossiers: await getDossierRepository().listDossiers(companyId) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** Composes a new version as a dossier_composition operation. Archived companies are refused (409). */
export async function POST(
  _request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    const result = await getDossierService().compose(companyId);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
