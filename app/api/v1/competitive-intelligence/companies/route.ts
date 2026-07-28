import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({
      companies: await getCiRepository().listCompanies({ includeArchived: true }),
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const company = await getCompetitiveIntelligenceService().createCompany(
      await readRequestObject(request),
    );
    return NextResponse.json({ company }, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

