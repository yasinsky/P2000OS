import { workspaceDb } from "../../../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { saveEconomyOrder, validEconomyOrder } from "@/lib/ai-routing/economy-order";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null) as { order?: unknown } | null;
  if (!validEconomyOrder(body?.order)) return NextResponse.json({ error: "Send every provider once, in order." }, { status: 400 });
  await saveEconomyOrder(workspaceDb(), body.order);
  return NextResponse.json({ order: body.order });
}
