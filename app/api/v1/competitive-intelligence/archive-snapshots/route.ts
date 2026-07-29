import { NextResponse } from "next/server";
import {
  ciErrorResponse,
  readRequestObject,
} from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    return NextResponse.json(
      await getCompetitiveIntelligenceService().useArchivedSnapshot(
        await readRequestObject(request),
      ),
      { status: 201 },
    );
  } catch (error) {
    return ciErrorResponse(error);
  }
}
