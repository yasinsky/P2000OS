import { createPersonaSchema, makePersona, sharedKnowledge } from "@/lib/personas/knowledge";
import { personaErrorResponse, readPersonaRequest } from "@/lib/personas/http";
import { getPersonaRepository } from "@/lib/personas/server";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const personas = await getPersonaRepository().list();
    const shared = new URL(request.url).searchParams.get("view") === "shared";
    return Response.json({ schemaVersion: "personas.v1", personas: shared ? personas.map(sharedKnowledge) : personas }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return personaErrorResponse(error); }
}
export async function POST(request: Request) {
  try {
    const input = createPersonaSchema.parse(await readPersonaRequest(request));
    const persona = await getPersonaRepository().create(makePersona(input, crypto.randomUUID(), new Date().toISOString()));
    return Response.json({ persona }, { status: 201 });
  } catch (error) { return personaErrorResponse(error); }
}
