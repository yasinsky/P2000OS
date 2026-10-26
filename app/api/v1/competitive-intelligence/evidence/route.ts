import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { confirmCapturedEmail } from "@/lib/dataset-files-import";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    return NextResponse.json({
      evidence: await getCiRepository().listEvidence({
        companyId: url.searchParams.get("company") ?? undefined,
        query: url.searchParams.get("q") ?? undefined,
        category: url.searchParams.get("category") ?? undefined,
      }),
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = await readRequestObject(request);
    const result = input.emailId ? await confirmCapturedEmail(input)
      : { ...await getCompetitiveIntelligenceService().capturePlainText(input), status: "added" };
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
