import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getDossierRepository } from "@/lib/competitive-intelligence/dossier-server";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

function parseVersion(value: string) {
  const version = Number(value);
  if (!Number.isInteger(version) || version < 1) {
    throw new CiValidationError("A dossier version is a positive whole number.", "INVALID_DOSSIER_VERSION");
  }
  return version;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ companyId: string; version: string }> },
) {
  try {
    const { companyId, version } = await context.params;
    const dossier = await getDossierRepository().getDossier(companyId, parseVersion(version));
    if (!dossier) throw new CiValidationError("Dossier version not found.", "DOSSIER_NOT_FOUND", 404);
    return NextResponse.json({ dossier });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
