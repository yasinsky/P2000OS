import { personaErrorResponse, readPersonaRequest } from "@/lib/personas/http";
import { getPersonaRepository } from "@/lib/personas/server";
import { createWizardDraft } from "@/lib/personas/wizard-service";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    return Response.json({ drafts: await getPersonaRepository().drafts() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return personaErrorResponse(error); }
}
export async function POST(request: Request) {
  try {
    return Response.json({ draft: await createWizardDraft(getPersonaRepository(), await readPersonaRequest(request)) }, { status: 201 });
  } catch (error) { return personaErrorResponse(error); }
}
