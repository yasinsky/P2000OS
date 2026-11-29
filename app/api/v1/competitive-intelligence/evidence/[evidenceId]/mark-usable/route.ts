import { NextResponse } from "next/server";
import { USABLE_LABEL } from "@/lib/competitive-intelligence/capture-quality";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// POST: a person checked a page that looked like an error page and says it is real content.
// Stored as an ordinary file label, so analysis and Ask include it again.
export async function POST(_request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  try {
    const { evidenceId } = await context.params;
    const repository = getCiRepository();
    if (!(await repository.getEvidence(evidenceId))) throw new CiValidationError("The file could not be found.", "EVIDENCE_NOT_FOUND", 404);
    await repository.addEvidenceLabel(evidenceId, USABLE_LABEL, new Date().toISOString());
    return NextResponse.json({ evidenceId, label: USABLE_LABEL });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
