import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { setMentionDismissed } from "@/lib/competitive-intelligence/mentions-server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { workspaceDb } from "@/lib/workspace/server";

export const dynamic = "force-dynamic";

/** POST { evidenceId, action: "dismiss" | "restore" }: set a page aside as not about this company, or put it back. The evidence is not changed. */
export async function POST(request: Request, context: { params: Promise<{ companyId: string }> }) {
  try {
    const { companyId } = await context.params;
    const body = await readRequestObject(request);
    if (typeof body.evidenceId !== "string" || !body.evidenceId.trim()) throw new CiValidationError("Choose a page.", "EVIDENCE_REQUIRED", 400);
    if (body.action !== "dismiss" && body.action !== "restore") throw new CiValidationError("Choose dismiss or restore.", "UNKNOWN_ACTION", 400);
    const company = await getCiRepository().getCompany(companyId);
    if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
    if (company.status !== "active") throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
    await setMentionDismissed(workspaceDb(), companyId, body.evidenceId.trim(), body.action === "dismiss");
    return NextResponse.json({ companyId, evidenceId: body.evidenceId.trim(), dismissed: body.action === "dismiss" });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
