import { PersonaError } from "./knowledge";
import { redactCv } from "./redact";
import type { PersonaRepository } from "./repository";
import type { PersonaSource } from "./types";
import { EVIDENCE_TYPE_KEYS, addSourceToDraft, frameSchema, newDraft, publishPersona, publishedPersonaId, reduceDraft, wizardActionSchema, type EvidenceType, type WizardDraft } from "./wizard";
import { buildSource, guessEvidenceType, type Converted } from "./wizard-sources";

// Server only: draft changes that touch storage. Shared by the API routes and the tests.

type Clock = { now: () => string; id: () => string };
const clock: Clock = { now: () => new Date().toISOString(), id: () => crypto.randomUUID() };
export type WizardDependencies = Partial<Clock> & {
  runDraft?: (draft: WizardDraft, sources: PersonaSource[]) => Promise<WizardDraft>;
  storeOriginal?: (bytes: ArrayBuffer, type: string, name: string) => Promise<{ key: string } | null>;
  deleteOriginal?: (key: string) => Promise<void>;
};

async function loadDraft(repository: PersonaRepository, draftId: string) {
  const draft = await repository.draft(draftId);
  if (!draft) throw new PersonaError("This persona draft no longer exists.", 404);
  return draft;
}

export async function createWizardDraft(repository: PersonaRepository, raw: unknown, dependencies: WizardDependencies = {}) {
  const { now, id } = { ...clock, ...dependencies };
  const frame = frameSchema.parse(raw);
  const draftId = frame.draftId ?? id();
  // A repeated request (a lost response, a double click) returns the draft already started.
  const existing = frame.draftId ? await repository.draft(draftId) : null;
  if (existing) return existing;
  return repository.createDraft(newDraft(frame, draftId, now()));
}

export async function addWizardSource(
  repository: PersonaRepository, draftId: string,
  input: { converted: Converted; evidenceType: string; revision: number; cvConsent: boolean },
  dependencies: WizardDependencies = {},
) {
  const { now, id } = { ...clock, ...dependencies };
  const draft = await loadDraft(repository, draftId);
  const evidenceType = (EVIDENCE_TYPE_KEYS as string[]).includes(input.evidenceType)
    ? input.evidenceType as EvidenceType : guessEvidenceType(input.converted.fileName ?? input.converted.title, input.converted.text);
  if (evidenceType === "cv" && !input.cvConsent) {
    throw new PersonaError("Confirm that you may use these CVs for persona research before uploading them.", 400);
  }
  // Ids start with "src-" so citations link into the source library.
  const built = buildSource(draft, input.converted, evidenceType, `src-w-${id()}`, now());
  // Check the draft accepts it before anything is stored.
  const next = addSourceToDraft(draft, built.ref, input.revision, now());
  if (built.keepOriginal && dependencies.storeOriginal && input.converted.bytes && input.converted.fileType) {
    built.source.originalKey = (await dependencies.storeOriginal(input.converted.bytes, input.converted.fileType, input.converted.fileName ?? built.ref.title))?.key ?? null;
  }
  await repository.saveSource(built.source);
  try {
    return { draft: await repository.saveDraft(next, draft.revision), source: built.ref };
  } catch (error) {
    await repository.deleteSource(built.source.id);
    throw error;
  }
}

export async function applyWizardAction(repository: PersonaRepository, draftId: string, raw: unknown, dependencies: WizardDependencies = {}) {
  const { now } = { ...clock, ...dependencies };
  const action = wizardActionSchema.parse(raw);
  const draft = action.action === "publish" ? await repository.draft(draftId) : await loadDraft(repository, draftId);
  if (action.action === "publish") {
    // A publish whose response was lost: the persona exists and the draft is gone. Say so instead of failing.
    const published = await repository.get(publishedPersonaId(draftId));
    if (published && (!draft || draft.personaId)) return { persona: published };
    if (!draft) throw new PersonaError("This persona draft no longer exists.", 404);
  }
  if (!draft) throw new PersonaError("This persona draft no longer exists.", 404);
  if (draft.personaId) throw new PersonaError("This draft was already published.", 409);
  if (draft.revision !== action.revision) throw new PersonaError("This draft changed in another tab. Reload to continue.", 409);

  if (action.action === "draft") {
    if (!dependencies.runDraft) throw new PersonaError("AI drafting is not available.", 503);
    const drafted = await dependencies.runDraft(draft, await repository.sourcesById(draft.sources.map((source) => source.id)));
    return { draft: await repository.saveDraft(drafted, draft.revision) };
  }

  if (action.action === "publish") {
    const sources = await repository.sourcesById(draft.sources.map((source) => source.id));
    const persona = publishPersona(draft, sources, publishedPersonaId(draft.id), now());
    // An earlier attempt may have created the persona and been cut off before finishing; reuse it.
    const existing = await repository.get(persona.id);
    if (!existing) await repository.create(persona);
    for (const source of sources) await repository.saveSource({ ...source, relatedPersonas: [...new Set([...source.relatedPersonas, persona.id])] });
    // The draft's job is done; the persona carries the claims, decisions and citations from here.
    await repository.deleteDraft(draft.id);
    return { persona: existing ?? persona };
  }

  const next = reduceDraft(draft, action, now());
  if (action.action === "tagSource") {
    const source = await repository.source(action.sourceId);
    if (source) {
      const becomesCv = action.evidenceType === "cv" && source.sourceType !== "cv";
      const redacted = becomesCv ? redactCv(source.content) : null;
      if (becomesCv && source.originalKey) await dependencies.deleteOriginal?.(source.originalKey);
      const title = becomesCv ? `${draft.frame.title} · profile ${source.id.slice(-6)}` : source.title;
      await repository.saveSource({
        ...source, sourceType: action.evidenceType, region: action.region || "needs_classification", marketVertical: action.vertical || "needs_classification",
        ...(redacted ? { content: redacted.text, redactions: redacted.count, title, sourceFile: "Pasted text", fileName: undefined, originalKey: null, sourceUrl: undefined } : {}),
      });
      if (redacted) {
        next.sources = next.sources.map((ref) => ref.id === source.id ? { ...ref, title, fileName: null, redactions: redacted.count, chars: redacted.text.length } : ref);
        // Excerpts quoted the unredacted text; they would no longer be found in the document.
        next.claims = next.claims.filter((claim) => claim.sourceId !== source.id);
      }
    }
  }
  const saved = await repository.saveDraft(next, draft.revision);
  if (action.action === "removeSource") {
    const source = await repository.source(action.sourceId);
    // Only documents this draft owns are deleted; one already cited by a published persona stays.
    if (source?.wizardDraftId === draft.id && !source.relatedPersonas.length) {
      if (source.originalKey) await dependencies.deleteOriginal?.(source.originalKey);
      await repository.deleteSource(source.id);
    }
  }
  return { draft: saved };
}

export async function discardWizardDraft(repository: PersonaRepository, draftId: string, dependencies: WizardDependencies = {}) {
  const draft = await loadDraft(repository, draftId);
  for (const ref of draft.sources) {
    const source = await repository.source(ref.id);
    if (source?.wizardDraftId !== draft.id || source.relatedPersonas.length) continue;
    if (source.originalKey) await dependencies.deleteOriginal?.(source.originalKey);
    await repository.deleteSource(source.id);
  }
  await repository.deleteDraft(draft.id);
}
