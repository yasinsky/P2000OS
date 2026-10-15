import { addProposal, decideProposal, decisionSchema, PersonaError, proposalSchema } from "@/lib/personas/knowledge";
import { personaErrorResponse, readPersonaRequest } from "@/lib/personas/http";
import { getPersonaRepository } from "@/lib/personas/server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ personaId: string }> };
export async function GET(_request: Request, context: Context) {
  try {
    const persona = await getPersonaRepository().get((await context.params).personaId);
    if (!persona) throw new PersonaError("Persona not found.", 404);
    return Response.json({ persona }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return personaErrorResponse(error); }
}
export async function POST(request: Request, context: Context) {
  try {
    const raw = await readPersonaRequest(request);
    const repository = getPersonaRepository();
    const persona = await repository.get((await context.params).personaId);
    if (!persona) throw new PersonaError("Persona not found.", 404);
    const deciding = typeof raw === "object" && raw !== null && "decision" in raw;
    const now = new Date().toISOString();
    if (deciding) {
      const input = decisionSchema.parse(raw);
      if (input.revision !== persona.revision) throw new PersonaError("This persona changed. Reload before reviewing.", 409);
      return Response.json({ persona: await repository.save(decideProposal(persona, input, now), input.revision) });
    }
    const input = proposalSchema.parse(raw);
    let sourceType: string | undefined;
    if (input.revision !== persona.revision) throw new PersonaError("This persona changed. Reload before adding evidence.", 409);
    if (input.sourceId) {
      const source = await repository.source(input.sourceId);
      if (!source) throw new PersonaError("Source not found.", 404);
      if (!source.content.includes(input.excerpt)) throw new PersonaError("The excerpt must be an exact quote from the selected source.");
      input.sourceTitle = source.title;
      input.sourceUrl = "";
      sourceType = source.sourceType;
    }
    if (input.evidenceId) {
      const evidence = await getCiRepository().getEvidence(input.evidenceId);
      if (!evidence || evidence.archivedAt) throw new PersonaError("Market evidence not found.", 404);
      if (!evidence.normalizedContent.includes(input.excerpt)) throw new PersonaError("The excerpt must be an exact quote from the selected evidence.");
      input.sourceTitle = evidence.title;
      input.sourceUrl = "";
    }
    const proposed = addProposal(persona, input, crypto.randomUUID(), now);
    if (sourceType) proposed.proposals[0].source.sourceType = sourceType;
    return Response.json({ persona: await repository.save(proposed, input.revision) }, { status: 201 });
  } catch (error) { return personaErrorResponse(error); }
}
