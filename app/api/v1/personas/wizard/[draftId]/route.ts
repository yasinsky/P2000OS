import { deleteOriginal } from "@/lib/file-assets";
import { personaErrorResponse, readPersonaRequest, sameOriginOrThrow } from "@/lib/personas/http";
import { PersonaError } from "@/lib/personas/knowledge";
import { getPersonaRepository } from "@/lib/personas/server";
import { runPersonaDraft } from "@/lib/personas/wizard-ai";
import { applyWizardAction, discardWizardDraft } from "@/lib/personas/wizard-service";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ draftId: string }> };
export async function GET(_request: Request, context: Context) {
  try {
    const draft = await getPersonaRepository().draft((await context.params).draftId);
    if (!draft) throw new PersonaError("This persona draft no longer exists.", 404);
    return Response.json({ draft }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return personaErrorResponse(error); }
}
export async function POST(request: Request, context: Context) {
  try {
    const raw = await readPersonaRequest(request);
    return Response.json(await applyWizardAction(getPersonaRepository(), (await context.params).draftId, raw, { runDraft: runPersonaDraft, deleteOriginal }));
  } catch (error) { return personaErrorResponse(error); }
}
export async function DELETE(request: Request, context: Context) {
  try {
    sameOriginOrThrow(request);
    await discardWizardDraft(getPersonaRepository(), (await context.params).draftId, { deleteOriginal });
    return Response.json({ ok: true });
  } catch (error) { return personaErrorResponse(error); }
}
