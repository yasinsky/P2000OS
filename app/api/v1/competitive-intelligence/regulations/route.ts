import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { regulationSlug } from "@/lib/competitive-intelligence/regulation-candidates";
import { refreshLinksForAllCompanies } from "@/lib/competitive-intelligence/partner-server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null) as { name?: unknown; decision?: unknown; kind?: unknown } | null;
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
    if (!name || (body?.decision !== "tracked" && body?.decision !== "ignored" && body?.decision !== "undecided")) return NextResponse.json({ error: "Send a name and a decision." }, { status: 400 });
    if (body.decision === "undecided") await getCiRepository().clearRegulationDecision(regulationSlug(name));
    else await getCiRepository().decideRegulation(regulationSlug(name), name, body.decision, new Date().toISOString(), body.kind === "format" || body.kind === "certification" ? body.kind : "regulation");
    // Statements start or stop linking to the regulation. The decision stands even if linking fails.
    const links = await refreshLinksForAllCompanies().catch(() => null);
    return NextResponse.json({ ok: true, links });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
