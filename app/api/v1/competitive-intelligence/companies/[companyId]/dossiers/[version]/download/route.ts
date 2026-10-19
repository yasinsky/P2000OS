import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getDossierRepository } from "@/lib/competitive-intelligence/dossier-server";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ companyId: string; version: string }> },
) {
  try {
    const { companyId, version } = await context.params;
    const number = Number(version);
    if (!Number.isInteger(number) || number < 1) {
      throw new CiValidationError("A dossier version is a positive whole number.", "INVALID_DOSSIER_VERSION");
    }
    const dossier = await getDossierRepository().getDossier(companyId, number);
    if (!dossier) throw new CiValidationError("Dossier version not found.", "DOSSIER_NOT_FOUND", 404);
    const slug = dossier.companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "company";
    return new Response(dossier.markdown, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${slug}-company-dossier-v${dossier.version}.md"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
