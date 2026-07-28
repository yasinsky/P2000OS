import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const entityType =
      body.entityType === "evidence" || body.entityType === "insight"
        ? body.entityType
        : null;
    if (!entityType) {
      throw new CiValidationError("Annotation entity type is invalid.");
    }
    await getCompetitiveIntelligenceService().addAnnotation(
      entityType,
      String(body.entityId ?? ""),
      String(body.body ?? ""),
    );
    return NextResponse.json({ created: true }, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

