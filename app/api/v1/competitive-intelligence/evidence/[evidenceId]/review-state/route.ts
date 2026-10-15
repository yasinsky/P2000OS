import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CI_IMPACTS, CI_REVIEW_STATUSES, CiValidationError, type CiImpact, type CiReviewStatus } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// POST { status?: new|under_review|assessed|archived, impact?: high|medium|low|null }
export async function POST(
  request: Request,
  context: { params: Promise<{ evidenceId: string }> },
) {
  try {
    const { evidenceId } = await context.params;
    const body = await readRequestObject(request);
    const statuses: string[] = CI_REVIEW_STATUSES.map(([id]) => id);
    const impacts: string[] = CI_IMPACTS.map(([id]) => id);
    const hasStatus = body.status !== undefined;
    const hasImpact = body.impact !== undefined;
    if (!hasStatus && !hasImpact) throw new CiValidationError("Provide a status or an impact.", "REVIEW_STATE_EMPTY");
    if (hasStatus && !statuses.includes(String(body.status))) throw new CiValidationError("Unknown review status.", "REVIEW_STATUS_INVALID");
    const impact = body.impact === null || body.impact === "" ? null : body.impact;
    if (hasImpact && impact !== null && !impacts.includes(String(impact))) throw new CiValidationError("Unknown impact.", "REVIEW_IMPACT_INVALID");
    const repository = getCiRepository();
    const evidence = await repository.getEvidence(evidenceId);
    if (!evidence) throw new CiValidationError("The evidence item could not be found.", "EVIDENCE_NOT_FOUND", 404);
    // "archived" is the shared archive (Archive view restores or deletes it), not a triage status.
    if (body.status === "archived") {
      await repository.archiveEntity("evidence", evidenceId, new Date().toISOString());
      return NextResponse.json({ evidenceId, status: "archived" });
    }
    await repository.setEvidenceReviewState({
      evidenceId,
      reviewStatus: hasStatus ? (body.status as CiReviewStatus) : undefined,
      impact: hasImpact ? (impact as CiImpact | null) : undefined,
      now: new Date().toISOString(),
    });
    return NextResponse.json({ evidenceId, ...(hasStatus ? { status: body.status } : {}), ...(hasImpact ? { impact } : {}) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
