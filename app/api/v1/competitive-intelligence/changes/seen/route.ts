import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { markSeen, userKeyOf } from "@/lib/competitive-intelligence/change-seen";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { currentWorkspace, workspaceDb } from "@/lib/workspace/server";

export const dynamic = "force-dynamic";

/**
 * Mark changes as seen for the signed-in person: the only way a "since last viewed" marker moves.
 * Body: { companyIds: string[], through: ISO timestamp }. `through` is the moment the page was rendered,
 * so a change recorded while it was open stays new. A marker only moves forward and never past now.
 */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const ids = Array.isArray(body.companyIds) ? [...new Set(body.companyIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 100))] : [];
    if (!ids.length || ids.length > 100) throw new CiValidationError("Choose the organisations to mark as seen.", "SEEN_COMPANIES_INVALID", 400);
    if (typeof body.through !== "string" || !Number.isFinite(Date.parse(body.through))) throw new CiValidationError("Send the time the page was rendered.", "SEEN_THROUGH_INVALID", 400);
    const db = workspaceDb();
    // Only organisations in this workspace: a marker for an unknown id would be silent junk.
    const { results } = await db.prepare(`SELECT id FROM ci_companies WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<{ id: string }>();
    const known = results.map((row) => row.id);
    if (!known.length) throw new CiValidationError("None of these organisations exist.", "SEEN_COMPANIES_UNKNOWN", 404);
    const seenThrough = await markSeen(db, userKeyOf(currentWorkspace().email), known, body.through, new Date());
    return NextResponse.json({ seenThrough, companyIds: known, status: "marked" });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
