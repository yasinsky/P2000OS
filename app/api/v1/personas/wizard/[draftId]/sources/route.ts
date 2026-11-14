import { storeOriginal } from "@/lib/file-assets";
import { personaErrorResponse, sameOriginOrThrow } from "@/lib/personas/http";
import { PersonaError } from "@/lib/personas/knowledge";
import { getPersonaRepository } from "@/lib/personas/server";
import { addWizardSource } from "@/lib/personas/wizard-service";
import { convertUpload, fetchLink, type Converted } from "@/lib/personas/wizard-sources";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ draftId: string }> };

// POST multipart { revision, evidenceType?, cvConsent?, and one of: file | url | text (+ title) }.
// The document is converted to text, CVs are stripped of identifiers, and only then stored.
export async function POST(request: Request, context: Context) {
  try {
    sameOriginOrThrow(request);
    const form = await request.formData();
    const field = (name: string) => { const value = form.get(name); return typeof value === "string" ? value.trim() : ""; };
    const file = form.get("file");
    let converted: Converted;
    if (file instanceof File) converted = await convertUpload(file);
    else if (field("url")) converted = await fetchLink(field("url"));
    else if (field("text")) {
      if (field("text").length < 200) throw new PersonaError("Paste at least a few paragraphs: a document this short cannot support a claim.");
      converted = { title: field("title").slice(0, 200) || "Pasted notes", text: field("text"), fileName: null, fileType: null, bytes: null };
    } else throw new PersonaError("Choose a file, paste a link, or paste text.");
    const result = await addWizardSource(getPersonaRepository(), (await context.params).draftId, {
      converted, evidenceType: field("evidenceType"), revision: Number(field("revision")), cvConsent: field("cvConsent") === "yes",
    }, { storeOriginal });
    return Response.json(result, { status: 201 });
  } catch (error) { return personaErrorResponse(error); }
}
