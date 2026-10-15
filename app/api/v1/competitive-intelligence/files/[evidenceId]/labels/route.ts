import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// PUT { labels: string[] }: replace the labels on one file. Labels are workflow
// metadata only; the evidence itself stays immutable.
export async function PUT(request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  try {
    const { evidenceId } = await context.params;
    const body = await readRequestObject(request);
    const repository = getCiRepository();
    if (!(await repository.getEvidence(evidenceId))) throw new CiValidationError("The file could not be found.", "EVIDENCE_NOT_FOUND", 404);
    const labels = Array.isArray(body.labels)
      ? [...new Set(body.labels.filter((label): label is string => typeof label === "string").map((label) => label.trim().replace(/\s+/g, " ")).filter((label) => label.length > 0 && label.length <= 40))].slice(0, 12)
      : [];
    await repository.setEvidenceLabels(evidenceId, labels, new Date().toISOString());
    return NextResponse.json({ evidenceId, labels });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
