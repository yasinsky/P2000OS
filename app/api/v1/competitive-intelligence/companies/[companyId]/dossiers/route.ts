import { NextResponse } from "next/server";
import { ciErrorResponse, validRequestId as sharedRequestId } from "@/lib/competitive-intelligence/http";
import { getDossierRepository, getDossierService } from "@/lib/competitive-intelligence/dossier-server";


export const dynamic = "force-dynamic";

const validRequestId = (value: unknown) => sharedRequestId(value, "DOSSIER_REQUEST_ID_INVALID", "Use a valid composition request ID.");

/** Versions of a company's dossier, newest first. */
export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    const requestId = new URL(request.url).searchParams.get("requestId");
    // Retrieve only: a refresh never starts another composition or AI call.
    if (requestId !== null) {
      return NextResponse.json(await getDossierService().composeResult(companyId, validRequestId(requestId)), { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ dossiers: await getDossierRepository().listDossiers(companyId) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** Composes a new version as a dossier_composition operation. Archived companies are refused (409). */
export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
) {
  try {
    const { companyId } = await context.params;
    // Older callers send no body; a request ID makes a replay share one composition.
    const body = await request.json().catch(() => ({})) as { requestId?: unknown };
    if (body.requestId === undefined) return NextResponse.json(await getDossierService().compose(companyId), { status: 201 });
    const result = await getDossierService().composeRequest(companyId, validRequestId(body.requestId));
    return NextResponse.json(result, { status: result.status === "succeeded" ? 201 : result.status === "running" ? 202 : 200 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
