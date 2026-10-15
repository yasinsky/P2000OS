import { NextResponse } from "next/server";
import { isArchiveAction, isArchiveEntity } from "@/lib/competitive-intelligence/archive";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// GET ?entity=company|evidence|statement|insight|brief: that entity's archive.
export async function GET(request: Request) {
  try {
    const entity = new URL(request.url).searchParams.get("entity");
    if (!isArchiveEntity(entity)) throw new CiValidationError("Unknown entity.", "ARCHIVE_ENTITY_INVALID", 400);
    return NextResponse.json({ items: await getCiRepository().listArchived(entity) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

// POST { entity, id, action: archive|restore|delete, text? }. Dismiss = archive; delete only works from the archive.
export async function POST(request: Request) {
  try {
    const { entity, id, action, text } = await readRequestObject(request);
    if (!isArchiveEntity(entity)) throw new CiValidationError("Unknown entity.", "ARCHIVE_ENTITY_INVALID", 400);
    if (!isArchiveAction(action)) throw new CiValidationError("Unknown archive action.", "ARCHIVE_ACTION_INVALID", 400);
    if (typeof id !== "string" || !id) throw new CiValidationError("Choose an item.", "ARCHIVE_ID_REQUIRED", 400);
    await getCompetitiveIntelligenceService().applyArchiveAction(entity, id, action, {
      text: typeof text === "string" ? text.slice(0, 600) : undefined,
    });
    return NextResponse.json({ entity, id, action });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
