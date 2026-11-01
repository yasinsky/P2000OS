import { NextResponse } from "next/server";
import { isRelevance } from "@/lib/competitive-intelligence/feature-relevance";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

export async function PUT(request: Request, context: { params: Promise<{ itemId: string }> }) {
  try {
    const { itemId } = await context.params;
    const body = await request.json().catch(() => null) as { relevance?: unknown } | null;
    if (!isRelevance(body?.relevance)) return NextResponse.json({ error: "Choose direct, background or noise." }, { status: 400 });
    await getCiRepository().setKnowledgeRelevance(itemId, body.relevance, "user");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
