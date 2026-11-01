import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { regulationSlug } from "@/lib/competitive-intelligence/regulation-candidates";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null) as { name?: unknown; decision?: unknown } | null;
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
    if (!name || (body?.decision !== "tracked" && body?.decision !== "ignored")) return NextResponse.json({ error: "Send a name and a decision." }, { status: 400 });
    await getCiRepository().decideRegulation(regulationSlug(name), name, body.decision, new Date().toISOString());
    return NextResponse.json({ ok: true });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
