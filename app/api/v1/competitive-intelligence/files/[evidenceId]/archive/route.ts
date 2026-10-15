import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// POST { action: "archive" | "restore" }: Dismiss moves evidence to the archive, where it
// is excluded from every analysis, list and export; restore brings it back unchanged.
export async function POST(request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  try {
    const { evidenceId } = await context.params;
    const { action } = await readRequestObject(request);
    if (action !== "archive" && action !== "restore") throw new CiValidationError("Choose archive or restore.", "ARCHIVE_ACTION_INVALID", 400);
    const repository = getCiRepository();
    if (!(await repository.getEvidence(evidenceId))) throw new CiValidationError("The file could not be found.", "EVIDENCE_NOT_FOUND", 404);
    if (action === "archive") await repository.archiveEvidence(evidenceId, new Date().toISOString());
    else await repository.restoreEvidence(evidenceId);
    return NextResponse.json({ evidenceId, archived: action === "archive" });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
