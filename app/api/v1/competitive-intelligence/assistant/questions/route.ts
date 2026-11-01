import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    await getCompetitiveIntelligenceService().answerQuestion(String(body.key ?? ""), String(body.question ?? ""), String(body.answer ?? ""));
    return NextResponse.json({ saved: true }, { status: 201 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
