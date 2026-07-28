import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ sources: await getCiRepository().listSources() });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const source = await getCompetitiveIntelligenceService().createSource(
      String(body.companyId ?? ""),
      body,
    );
    return NextResponse.json({ source }, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

