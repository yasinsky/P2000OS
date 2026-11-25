import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { researchRegulationName } from "@/lib/competitive-intelligence/partner-server";

export const dynamic = "force-dynamic";

// One web search for one name, started by a person from the Regulators tab.
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null) as { name?: unknown; kind?: unknown } | null;
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
    if (!name) return NextResponse.json({ error: "Send a name." }, { status: 400 });
    const kind = body?.kind === "format" || body?.kind === "certification" ? body.kind : "regulation";
    return NextResponse.json(await researchRegulationName(name, kind));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
