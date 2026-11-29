import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { isIdentityHeld } from "@/lib/competitive-intelligence/source-identity";
import { rejectUnreviewedFromSource, restoreRejectedFromSource } from "@/lib/competitive-intelligence/source-impact";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

/**
 * POST { action: "reject" | "restore" } on a source held for an identity mismatch: rejects the
 * still-unreviewed signals and events that came only from it, or puts them back. Reviewed
 * items and items another source also supports are never touched.
 */
export async function POST(request: Request, context: { params: Promise<{ sourceId: string }> }) {
  try {
    const { sourceId } = await context.params;
    const body = await readRequestObject(request);
    if (body.action !== "reject" && body.action !== "restore") throw new CiValidationError("Choose reject or restore.", "INVALID_HELD_MATERIAL_ACTION");
    const repository = getCiRepository();
    const source = await repository.getSource(sourceId);
    if (!source) throw new CiValidationError("The source could not be found.", "SOURCE_NOT_FOUND", 404);
    if (body.action === "reject" && !isIdentityHeld(source)) throw new CiValidationError("Only a source held for an identity mismatch can have its material rejected.", "SOURCE_NOT_HELD", 409);
    const result = body.action === "reject"
      ? await rejectUnreviewedFromSource(repository.db, sourceId, new Date().toISOString())
      : await restoreRejectedFromSource(repository.db, sourceId);
    return NextResponse.json({ action: body.action, ...result });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
